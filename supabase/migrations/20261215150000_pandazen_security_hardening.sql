-- Pandazen security hardening: persistent admin login rate limiting,
-- strict admin input/URL/wildcard checks, and explicit RPC privilege enforcement.

create table if not exists public.pandazen_admin_login_attempts (
  ip_hash text primary key,
  failed_count integer not null default 0 check (failed_count >= 0),
  first_failed_at timestamptz not null default now(),
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.pandazen_admin_login_attempts enable row level security;
revoke all on public.pandazen_admin_login_attempts from public, anon, authenticated;
grant all on public.pandazen_admin_login_attempts to service_role;

create or replace function public.pandazen_admin_login_guard(
  p_ip_hash text,
  p_outcome text default 'check'
)
returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_window interval := interval '15 minutes';
  v_max_failures constant integer := 5;
  v_row public.pandazen_admin_login_attempts%rowtype;
  v_retry_seconds integer;
begin
  if p_ip_hash is null or length(trim(p_ip_hash)) < 16 or length(p_ip_hash) > 128 then
    raise exception 'Invalid client identifier' using errcode = '22023';
  end if;

  if p_outcome not in ('check', 'fail', 'success') then
    raise exception 'Invalid login guard outcome' using errcode = '22023';
  end if;

  -- Opportunistic cleanup of stale attempt rows older than 1 day.
  delete from public.pandazen_admin_login_attempts
  where updated_at < v_now - interval '1 day';

  if p_outcome = 'success' then
    delete from public.pandazen_admin_login_attempts where ip_hash = p_ip_hash;
    return jsonb_build_object('allowed', true, 'retry_after_seconds', 0);
  end if;

  if p_outcome = 'check' then
    select * into v_row
    from public.pandazen_admin_login_attempts
    where ip_hash = p_ip_hash;

    if found and v_row.locked_until is not null and v_row.locked_until > v_now then
      v_retry_seconds := greatest(1, ceil(extract(epoch from (v_row.locked_until - v_now)))::integer);
      return jsonb_build_object('allowed', false, 'retry_after_seconds', v_retry_seconds);
    end if;

    return jsonb_build_object('allowed', true, 'retry_after_seconds', 0);
  end if;

  insert into public.pandazen_admin_login_attempts (ip_hash, failed_count, first_failed_at, locked_until, updated_at)
  values (p_ip_hash, 0, v_now, null, v_now)
  on conflict (ip_hash) do nothing;

  select * into v_row
  from public.pandazen_admin_login_attempts
  where ip_hash = p_ip_hash
  for update;

  if v_row.locked_until is not null and v_row.locked_until > v_now then
    v_retry_seconds := greatest(1, ceil(extract(epoch from (v_row.locked_until - v_now)))::integer);
    return jsonb_build_object('allowed', false, 'retry_after_seconds', v_retry_seconds);
  end if;

  if v_row.failed_count = 0 or (v_now - v_row.first_failed_at) >= v_window or (v_row.locked_until is not null and v_row.locked_until <= v_now) then
    update public.pandazen_admin_login_attempts
    set failed_count = 1,
        first_failed_at = v_now,
        locked_until = null,
        updated_at = v_now
    where ip_hash = p_ip_hash
    returning * into v_row;
  else
    update public.pandazen_admin_login_attempts
    set failed_count = v_row.failed_count + 1,
        locked_until = case when v_row.failed_count + 1 >= v_max_failures then v_now + v_window else null end,
        updated_at = v_now
    where ip_hash = p_ip_hash
    returning * into v_row;
  end if;

  if v_row.locked_until is not null and v_row.locked_until > v_now then
    v_retry_seconds := greatest(1, ceil(extract(epoch from (v_row.locked_until - v_now)))::integer);
    return jsonb_build_object('allowed', false, 'retry_after_seconds', v_retry_seconds);
  end if;

  return jsonb_build_object('allowed', true, 'retry_after_seconds', 0);
end;
$$;

create or replace function public.pandazen_admin_action(
  p_action text,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_today date := (now() at time zone 'UTC')::date;
  v_today_start timestamptz := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
  v_search text := nullif(trim(coalesce(p_payload ->> 'search', '')), '');
  v_search_escaped text;
  v_filter text := coalesce(nullif(trim(p_payload ->> 'filter'), ''), 'all');
  v_title text;
  v_description text;
  v_icon text;
  v_task_type text;
  v_metric_key text;
  v_goal integer;
  v_reward bigint;
  v_action_url text;
  v_task_key text;
  v_is_active boolean;
  v_raw_is_active jsonb;
  v_total_users bigint;
  v_active_15m bigint;
  v_active_24h bigint;
  v_active_7d bigint;
  v_new_today bigint;
  v_daily_claims_today bigint;
  v_total_bamboo bigint;
begin
  if p_action is null or p_action not in ('get_dashboard', 'create_task', 'toggle_task', 'delete_task') then
    raise exception 'Unknown admin action' using errcode = '22023';
  end if;

  if v_search is not null then
    v_search_escaped := replace(
      replace(
        replace(substr(v_search, 1, 80), '\', '\\'),
        '%', '\%'
      ),
      '_', '\_'
    );
  end if;

  if p_action = 'create_task' then
    v_title := trim(coalesce(p_payload ->> 'title', ''));
    v_description := trim(coalesce(p_payload ->> 'description', ''));
    v_icon := coalesce(nullif(trim(p_payload ->> 'icon'), ''), '✦');
    v_task_type := coalesce(nullif(trim(p_payload ->> 'task_type'), ''), 'link');
    v_metric_key := nullif(trim(coalesce(p_payload ->> 'metric_key', '')), '');
    v_action_url := nullif(trim(coalesce(p_payload ->> 'action_url', '')), '');

    if length(v_title) < 2 or length(v_title) > 80 then
      raise exception 'Task title must be between 2 and 80 characters' using errcode = '22023';
    end if;
    if length(v_description) > 200 then
      raise exception 'Task description must be 200 characters or fewer' using errcode = '22023';
    end if;
    if length(v_icon) > 16 or v_icon ~ '[<>]' then
      raise exception 'Task icon must be 16 characters or fewer without HTML brackets' using errcode = '22023';
    end if;
    if v_task_type not in ('link', 'daily_metric') then
      raise exception 'Invalid task type' using errcode = '22023';
    end if;

    begin
      v_reward := (p_payload ->> 'reward')::bigint;
    exception when others then
      raise exception 'Reward must be a whole number' using errcode = '22023';
    end;
    if v_reward is null or v_reward < 1 or v_reward > 10000000 then
      raise exception 'Reward must be between 1 and 10,000,000' using errcode = '22023';
    end if;

    if v_task_type = 'link' then
      if v_action_url is null or length(v_action_url) > 500 or v_action_url !~* '^https://.+' then
        raise exception 'Link tasks require a valid https:// URL (max 500 characters)' using errcode = '22023';
      end if;
      v_metric_key := null;
      v_goal := 1;
    else
      if v_metric_key is null or v_metric_key not in ('taps', 'upgrades', 'invites') then
        raise exception 'Daily quest requires metric_key: taps, upgrades, or invites' using errcode = '22023';
      end if;
      begin
        v_goal := coalesce((p_payload ->> 'goal')::integer, 1);
      exception when others then
        raise exception 'Goal must be a whole number' using errcode = '22023';
      end;
      if v_goal < 1 or v_goal > 100000 then
        raise exception 'Goal must be between 1 and 100,000' using errcode = '22023';
      end if;
      v_action_url := null;
    end if;

    v_task_key := 'task_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);

    insert into public.pandazen_tasks (
      task_key, title, description, icon, task_type, metric_key, goal, reward, action_url, is_active, sort_order
    )
    values (
      v_task_key,
      v_title,
      v_description,
      v_icon,
      v_task_type,
      v_metric_key,
      v_goal,
      v_reward,
      v_action_url,
      true,
      coalesce((select max(sort_order) + 1 from public.pandazen_tasks), 10)
    );
  elsif p_action = 'toggle_task' then
    v_task_key := trim(coalesce(p_payload ->> 'task_key', ''));
    if v_task_key = '' then
      raise exception 'task_key is required' using errcode = '22023';
    end if;
    v_raw_is_active := p_payload -> 'is_active';
    if v_raw_is_active is null or jsonb_typeof(v_raw_is_active) <> 'boolean' then
      raise exception 'is_active must be a boolean' using errcode = '22023';
    end if;
    v_is_active := (v_raw_is_active #>> '{}')::boolean;

    update public.pandazen_tasks
    set is_active = v_is_active
    where task_key = v_task_key;

    if not found then
      raise exception 'Task not found' using errcode = '22023';
    end if;
  elsif p_action = 'delete_task' then
    v_task_key := trim(coalesce(p_payload ->> 'task_key', ''));
    if v_task_key in ('daily_taps', 'daily_upgrade', 'daily_invite') then
      raise exception 'Core daily quests cannot be deleted — pause them instead' using errcode = '22023';
    end if;
    delete from public.pandazen_tasks where task_key = v_task_key;
    if not found then
      raise exception 'Task not found' using errcode = '22023';
    end if;
  end if;

  select
    count(*),
    count(*) filter (where last_active_at >= v_now - interval '15 minutes'),
    count(*) filter (where last_active_at >= v_now - interval '24 hours'),
    count(*) filter (where last_active_at >= v_now - interval '7 days'),
    count(*) filter (where created_at >= v_today_start),
    count(*) filter (where last_daily_claim = v_today),
    coalesce(sum(bamboo), 0)::bigint
  into
    v_total_users,
    v_active_15m,
    v_active_24h,
    v_active_7d,
    v_new_today,
    v_daily_claims_today,
    v_total_bamboo
  from public.pandazen_players;

  return jsonb_build_object(
    'stats', jsonb_build_object(
      'total_users', v_total_users,
      'active_15m', v_active_15m,
      'active_24h', v_active_24h,
      'active_7d', v_active_7d,
      'new_today', v_new_today,
      'daily_claims_today', v_daily_claims_today,
      'total_bamboo', v_total_bamboo,
      'total_referrals', (select count(*) from public.pandazen_referrals),
      'total_link_claims', (select count(*) from public.pandazen_task_claims)
    ),
    'tasks', coalesce((
      select jsonb_agg(jsonb_build_object(
        'task_key', t.task_key,
        'title', t.title,
        'description', t.description,
        'icon', t.icon,
        'task_type', t.task_type,
        'metric_key', t.metric_key,
        'goal', t.goal,
        'reward', t.reward,
        'action_url', t.action_url,
        'is_active', t.is_active,
        'sort_order', t.sort_order,
        'created_at', t.created_at,
        'claim_count', case
          when t.task_type = 'link' then coalesce(lc.cnt, 0)
          else coalesce(mc.cnt, 0)
        end
      ) order by t.sort_order asc, t.created_at asc)
      from public.pandazen_tasks t
      left join (
        select task_key, count(*) as cnt
        from public.pandazen_task_claims
        group by task_key
      ) lc on t.task_type = 'link' and lc.task_key = t.task_key
      left join (
        select mission_key, count(*) as cnt
        from public.pandazen_mission_progress
        where claimed_at is not null
        group by mission_key
      ) mc on t.task_type <> 'link' and mc.mission_key = t.task_key
    ), '[]'::jsonb),
    'players', coalesce((
      select jsonb_agg(jsonb_build_object(
        'telegram_id', p.telegram_id,
        'first_name', p.first_name,
        'username', p.username,
        'level', public.pandazen_level_name(p.bamboo),
        'bamboo', p.bamboo,
        'tap_power', p.tap_power,
        'passive_income_per_hour', p.passive_income_per_hour,
        'daily_streak', p.daily_streak,
        'last_active_at', p.last_active_at,
        'created_at', p.created_at
      ) order by
        (case when v_filter = 'top' then p.bamboo else 0::bigint end) desc,
        p.last_active_at desc
      )
      from (
        select *
        from public.pandazen_players
        where (
          v_search_escaped is null
          or first_name ilike '%' || v_search_escaped || '%' escape '\'
          or coalesce(username, '') ilike '%' || v_search_escaped || '%' escape '\'
          or telegram_id::text like '%' || v_search_escaped || '%' escape '\'
        )
        and (
          v_filter <> 'active_24h'
          or last_active_at >= v_now - interval '24 hours'
        )
        order by
          (case when v_filter = 'top' then bamboo else 0::bigint end) desc,
          last_active_at desc
        limit 100
      ) p
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.pandazen_admin_login_guard(text, text) from public, anon, authenticated;
grant execute on function public.pandazen_admin_login_guard(text, text) to service_role;

revoke all on function public.pandazen_admin_action(text, jsonb) from public, anon, authenticated;
grant execute on function public.pandazen_admin_action(text, jsonb) to service_role;

revoke all on function public.pandazen_action(bigint, text, text, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.pandazen_action(bigint, text, text, text, text, text, jsonb) to service_role;

revoke all on function public.pandazen_level_name(bigint) from public, anon, authenticated;
grant execute on function public.pandazen_level_name(bigint) to service_role;
