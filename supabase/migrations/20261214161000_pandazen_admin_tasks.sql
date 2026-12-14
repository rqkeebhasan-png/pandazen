create table if not exists public.pandazen_tasks (
  task_key text primary key,
  title text not null,
  description text not null default '',
  icon text not null default '✦',
  task_type text not null check (task_type in ('daily_metric', 'link')),
  metric_key text check (metric_key is null or metric_key in ('taps', 'upgrades', 'invites')),
  goal integer not null default 1 check (goal > 0),
  reward bigint not null check (reward > 0),
  action_url text,
  is_active boolean not null default true,
  sort_order integer not null default 100,
  created_at timestamptz not null default now()
);

create table if not exists public.pandazen_task_claims (
  telegram_id bigint not null references public.pandazen_players(telegram_id) on delete cascade,
  task_key text not null references public.pandazen_tasks(task_key) on delete cascade,
  claimed_at timestamptz not null default now(),
  primary key (telegram_id, task_key)
);

alter table public.pandazen_tasks enable row level security;
alter table public.pandazen_task_claims enable row level security;

revoke all on public.pandazen_tasks, public.pandazen_task_claims from public, anon, authenticated;
grant all on public.pandazen_tasks, public.pandazen_task_claims to service_role;

create index if not exists pandazen_players_last_active_idx
  on public.pandazen_players (last_active_at desc);

create index if not exists pandazen_players_created_at_idx
  on public.pandazen_players (created_at desc);

create index if not exists pandazen_task_claims_task_key_idx
  on public.pandazen_task_claims (task_key);

create index if not exists pandazen_mission_progress_claimed_idx
  on public.pandazen_mission_progress (mission_key)
  where claimed_at is not null;

insert into public.pandazen_tasks (
  task_key, title, description, icon, task_type, metric_key, goal, reward, action_url, is_active, sort_order
)
values
  ('daily_taps', 'Wake up the panda', 'Tap your panda 25 times today.', '⚡', 'daily_metric', 'taps', 25, 50, null, true, 1),
  ('daily_upgrade', 'A little glow-up', 'Pick up one dojo upgrade today.', '↑', 'daily_metric', 'upgrades', 1, 75, null, true, 2),
  ('daily_invite', 'Panda pals', 'Invite a friend to join your grove.', '♡', 'daily_metric', 'invites', 1, 100, null, true, 3)
on conflict (task_key) do nothing;

create or replace function public.pandazen_action(
  p_telegram_id bigint,
  p_first_name text,
  p_username text,
  p_photo_url text,
  p_start_param text,
  p_action text,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_player public.pandazen_players%rowtype;
  v_today date := (now() at time zone 'UTC')::date;
  v_now timestamptz := clock_timestamp();
  v_elapsed_seconds numeric;
  v_capped_seconds numeric;
  v_offline_hours numeric(5, 2);
  v_passive_accrued numeric(18, 6);
  v_offline_earned bigint;
  v_new_passive_buffer numeric(14, 6);
  v_new_energy numeric(14, 3);
  v_new_bamboo bigint;
  v_raw_include_social jsonb;
  v_include_social boolean;
  v_referrer_id bigint;
  v_referred_id bigint;
  v_raw_tap_count jsonb;
  v_tap_count integer;
  v_affordable_taps integer;
  v_applied_taps integer;
  v_mission_key text;
  v_task public.pandazen_tasks%rowtype;
  v_claimed_key text;
  v_upgrade_key text;
  v_upgrade_level integer;
  v_upgrade_cost bigint;
  v_daily_day integer;
  v_daily_reward bigint;
begin
  if p_telegram_id is null or p_telegram_id <= 0 then
    raise exception 'A verified Telegram account is required' using errcode = '22023';
  end if;

  if p_action is null or p_action not in ('get_game_state', 'tap_bamboo', 'upgrade_game', 'claim_mission', 'claim_daily_reward') then
    raise exception 'Unknown game action' using errcode = '22023';
  end if;

  v_raw_include_social := coalesce(p_payload, '{}'::jsonb) -> 'include_social';
  if v_raw_include_social is null or v_raw_include_social = 'null'::jsonb then
    v_include_social := true;
  elsif jsonb_typeof(v_raw_include_social) <> 'boolean' then
    raise exception 'include_social must be a boolean' using errcode = '22023';
  else
    v_include_social := (v_raw_include_social #>> '{}')::boolean;
  end if;

  insert into public.pandazen_players (telegram_id, first_name, username, photo_url)
  values (
    p_telegram_id,
    coalesce(nullif(trim(p_first_name), ''), 'Panda friend'),
    nullif(trim(p_username), ''),
    nullif(trim(p_photo_url), '')
  )
  on conflict (telegram_id) do update
  set first_name = excluded.first_name,
      username = excluded.username,
      photo_url = excluded.photo_url,
      updated_at = v_now
  where (
    public.pandazen_players.first_name,
    public.pandazen_players.username,
    public.pandazen_players.photo_url
  ) is distinct from (
    excluded.first_name,
    excluded.username,
    excluded.photo_url
  );

  select * into v_player
  from public.pandazen_players
  where telegram_id = p_telegram_id
  for update;

  if v_player.referred_by is null and p_start_param is not null then
    select telegram_id into v_referrer_id
    from public.pandazen_players
    where referral_code = p_start_param
      and telegram_id <> p_telegram_id;

    if v_referrer_id is not null then
      insert into public.pandazen_referrals (referred_telegram_id, referrer_telegram_id)
      values (p_telegram_id, v_referrer_id)
      on conflict (referred_telegram_id) do nothing
      returning referred_telegram_id into v_referred_id;

      if v_referred_id is not null then
        update public.pandazen_players
        set bamboo = bamboo + 100,
            referred_by = v_referrer_id,
            updated_at = v_now
        where telegram_id = p_telegram_id
        returning * into v_player;

        update public.pandazen_players
        set bamboo = bamboo + 100,
            updated_at = v_now
        where telegram_id = v_referrer_id;

        insert into public.pandazen_mission_progress (telegram_id, mission_date, mission_key, progress)
        select v_referrer_id, v_today, t.task_key, least(t.goal, 1)
        from public.pandazen_tasks t
        where t.is_active
          and t.task_type = 'daily_metric'
          and t.metric_key = 'invites'
        on conflict (telegram_id, mission_date, mission_key) do update
        set progress = least(
          (select goal from public.pandazen_tasks where task_key = excluded.mission_key),
          public.pandazen_mission_progress.progress + 1
        );
      end if;
    end if;
  end if;

  v_elapsed_seconds := greatest(0, extract(epoch from (v_now - v_player.last_active_at)));
  v_capped_seconds := least(10800::numeric, v_elapsed_seconds);
  v_offline_hours := round((v_capped_seconds / 3600)::numeric, 2)::numeric(5, 2);
  v_passive_accrued := v_player.passive_bamboo_buffer + (v_player.passive_income_per_hour::numeric * v_capped_seconds / 3600);
  v_offline_earned := floor(v_passive_accrued)::bigint;
  v_new_passive_buffer := (v_passive_accrued - v_offline_earned)::numeric(14, 6);
  v_new_energy := least(
    v_player.max_energy::numeric,
    v_player.energy + (greatest(0, extract(epoch from (v_now - v_player.last_energy_at))) / 60 * v_player.energy_regen_per_minute)
  )::numeric(14, 3);
  v_new_bamboo := v_player.bamboo + v_offline_earned;

  if p_action = 'get_game_state' then
    update public.pandazen_players
    set bamboo = v_new_bamboo,
        passive_bamboo_buffer = v_new_passive_buffer,
        energy = v_new_energy,
        last_active_at = v_now,
        last_energy_at = v_now,
        updated_at = v_now
    where telegram_id = p_telegram_id
    returning * into v_player;
  elsif p_action = 'tap_bamboo' then
    v_raw_tap_count := coalesce(p_payload, '{}'::jsonb) -> 'tap_count';
    if v_raw_tap_count is null or v_raw_tap_count = 'null'::jsonb then
      v_tap_count := 1;
    elsif jsonb_typeof(v_raw_tap_count) <> 'number'
      or not (v_raw_tap_count::text ~ '^[0-9]{1,3}$') then
      raise exception 'Tap count must be a whole number' using errcode = '22023';
    else
      v_tap_count := (v_raw_tap_count #>> '{}')::integer;
    end if;

    if v_tap_count < 1 or v_tap_count > 50 then
      raise exception 'Tap count must be between 1 and 50' using errcode = '22023';
    end if;

    v_affordable_taps := floor(v_new_energy / v_player.tap_power)::integer;
    if v_affordable_taps <= 0 then
      raise exception 'Not enough energy to tap' using errcode = '22023';
    end if;

    v_applied_taps := least(v_tap_count, v_affordable_taps);

    update public.pandazen_players
    set bamboo = v_new_bamboo + (v_applied_taps * tap_power),
        passive_bamboo_buffer = v_new_passive_buffer,
        energy = v_new_energy - (v_applied_taps * tap_power),
        last_active_at = v_now,
        last_energy_at = v_now,
        updated_at = v_now
    where telegram_id = p_telegram_id
    returning * into v_player;

    insert into public.pandazen_mission_progress (telegram_id, mission_date, mission_key, progress)
    select p_telegram_id, v_today, t.task_key, least(t.goal, v_applied_taps)
    from public.pandazen_tasks t
    where t.is_active
      and t.task_type = 'daily_metric'
      and t.metric_key = 'taps'
    on conflict (telegram_id, mission_date, mission_key) do update
    set progress = least(
      (select goal from public.pandazen_tasks where task_key = excluded.mission_key),
      public.pandazen_mission_progress.progress + v_applied_taps
    );
  elsif p_action = 'upgrade_game' then
    v_upgrade_key := p_payload ->> 'upgrade_key';

    case v_upgrade_key
      when 'tap_power' then
        v_upgrade_level := v_player.tap_power_level;
        v_upgrade_cost := ceil(100 * power(1.65::numeric, v_upgrade_level))::bigint;
      when 'max_energy' then
        v_upgrade_level := v_player.max_energy_level;
        v_upgrade_cost := ceil(100 * power(1.65::numeric, v_upgrade_level))::bigint;
      when 'energy_regen' then
        v_upgrade_level := v_player.energy_regen_level;
        v_upgrade_cost := ceil(150 * power(1.65::numeric, v_upgrade_level))::bigint;
      when 'passive_income' then
        v_upgrade_level := v_player.passive_income_level;
        v_upgrade_cost := ceil(200 * power(1.65::numeric, v_upgrade_level))::bigint;
      else
        raise exception 'Unknown upgrade' using errcode = '22023';
    end case;

    if v_new_bamboo < v_upgrade_cost then
      raise exception 'Not enough bamboo for this upgrade' using errcode = '22023';
    end if;

    update public.pandazen_players
    set bamboo = v_new_bamboo - v_upgrade_cost,
        passive_bamboo_buffer = v_new_passive_buffer,
        energy = v_new_energy,
        last_active_at = v_now,
        last_energy_at = v_now,
        tap_power = tap_power + case when v_upgrade_key = 'tap_power' then 1 else 0 end,
        max_energy = max_energy + case when v_upgrade_key = 'max_energy' then 250 else 0 end,
        energy_regen_per_minute = energy_regen_per_minute + case when v_upgrade_key = 'energy_regen' then 1 else 0 end,
        passive_income_per_hour = passive_income_per_hour + case when v_upgrade_key = 'passive_income' then 25 else 0 end,
        tap_power_level = tap_power_level + case when v_upgrade_key = 'tap_power' then 1 else 0 end,
        max_energy_level = max_energy_level + case when v_upgrade_key = 'max_energy' then 1 else 0 end,
        energy_regen_level = energy_regen_level + case when v_upgrade_key = 'energy_regen' then 1 else 0 end,
        passive_income_level = passive_income_level + case when v_upgrade_key = 'passive_income' then 1 else 0 end,
        updated_at = v_now
    where telegram_id = p_telegram_id
    returning * into v_player;

    insert into public.pandazen_mission_progress (telegram_id, mission_date, mission_key, progress)
    select p_telegram_id, v_today, t.task_key, least(t.goal, 1)
    from public.pandazen_tasks t
    where t.is_active
      and t.task_type = 'daily_metric'
      and t.metric_key = 'upgrades'
    on conflict (telegram_id, mission_date, mission_key) do update
    set progress = least(
      (select goal from public.pandazen_tasks where task_key = excluded.mission_key),
      public.pandazen_mission_progress.progress + 1
    );
  elsif p_action = 'claim_mission' then
    v_mission_key := p_payload ->> 'mission_id';

    select * into v_task
    from public.pandazen_tasks
    where task_key = v_mission_key
      and is_active = true;

    if not found then
      raise exception 'Unknown or inactive mission' using errcode = '22023';
    end if;

    if v_task.task_type = 'daily_metric' then
      update public.pandazen_mission_progress
      set claimed_at = v_now
      where telegram_id = p_telegram_id
        and mission_date = v_today
        and mission_key = v_task.task_key
        and progress >= v_task.goal
        and claimed_at is null;

      if not found then
        raise exception 'Mission reward is unavailable or already collected' using errcode = '22023';
      end if;
    else
      insert into public.pandazen_task_claims (telegram_id, task_key, claimed_at)
      values (p_telegram_id, v_task.task_key, v_now)
      on conflict (telegram_id, task_key) do nothing
      returning task_key into v_claimed_key;

      if v_claimed_key is null then
        raise exception 'Task reward has already been collected' using errcode = '22023';
      end if;
    end if;

    update public.pandazen_players
    set bamboo = v_new_bamboo + v_task.reward,
        passive_bamboo_buffer = v_new_passive_buffer,
        energy = v_new_energy,
        last_active_at = v_now,
        last_energy_at = v_now,
        updated_at = v_now
    where telegram_id = p_telegram_id
    returning * into v_player;
  elsif p_action = 'claim_daily_reward' then
    if v_player.last_daily_claim = v_today then
      raise exception 'Today’s daily gift has already been collected' using errcode = '22023';
    end if;

    v_daily_day := case
      when v_player.last_daily_claim = v_today - 1 then v_player.daily_streak + 1
      else 1
    end;
    v_daily_reward := 100 + (least(v_daily_day, 7) - 1) * 25;

    update public.pandazen_players
    set bamboo = v_new_bamboo + v_daily_reward,
        passive_bamboo_buffer = v_new_passive_buffer,
        energy = v_new_energy,
        daily_streak = v_daily_day,
        last_daily_claim = v_today,
        last_active_at = v_now,
        last_energy_at = v_now,
        updated_at = v_now
    where telegram_id = p_telegram_id
    returning * into v_player;
  end if;

  return jsonb_build_object(
    'player', jsonb_build_object(
      'display_name', coalesce(v_player.first_name, 'Panda friend'),
      'avatar_emoji', '🐼',
      'level', public.pandazen_level_name(v_player.bamboo),
      'bamboo', v_player.bamboo,
      'energy', floor(v_player.energy),
      'max_energy', v_player.max_energy,
      'tap_power', v_player.tap_power,
      'energy_regen_per_minute', v_player.energy_regen_per_minute,
      'passive_income_per_hour', v_player.passive_income_per_hour,
      'daily_streak', v_player.daily_streak,
      'daily_reward', jsonb_build_object(
        'available', v_player.last_daily_claim is distinct from v_today,
        'streak_day', case
          when v_player.last_daily_claim = v_today - 1 then v_player.daily_streak + 1
          else 1
        end,
        'amount', 100 + (least(
          case when v_player.last_daily_claim = v_today - 1 then v_player.daily_streak + 1 else 1 end,
          7
        ) - 1) * 25
      ),
      'referral_code', v_player.referral_code,
      'referral_link', 'https://t.me/PandazenBot?startapp=' || v_player.referral_code
    ),
    'offline_earnings', jsonb_build_object(
      'amount', v_offline_earned,
      'hours', v_offline_hours
    ),
    'missions', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', t.task_key,
        'title', t.title,
        'description', t.description,
        'icon', t.icon,
        'task_type', t.task_type,
        'action_url', t.action_url,
        'progress', case
          when t.task_type = 'link' then case when tc.claimed_at is not null then 1 else 0 end
          else coalesce(mp.progress, 0)
        end,
        'goal', t.goal,
        'progress_percent', case
          when t.task_type = 'link' then case when tc.claimed_at is not null then 100 else 0 end
          else floor(least(100, coalesce(mp.progress, 0)::numeric / t.goal * 100))
        end,
        'reward', t.reward,
        'completed', case
          when t.task_type = 'link' then true
          else coalesce(mp.progress, 0) >= t.goal
        end,
        'claimed', case
          when t.task_type = 'link' then tc.claimed_at is not null
          else mp.claimed_at is not null
        end
      ) order by t.sort_order asc, t.created_at asc), '[]'::jsonb)
      from public.pandazen_tasks t
      left join public.pandazen_mission_progress mp
        on t.task_type = 'daily_metric'
        and mp.telegram_id = p_telegram_id
        and mp.mission_date = v_today
        and mp.mission_key = t.task_key
      left join public.pandazen_task_claims tc
        on t.task_type = 'link'
        and tc.telegram_id = p_telegram_id
        and tc.task_key = t.task_key
      where t.is_active = true
    ),
    'upgrades', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'key', u.upgrade_key,
        'name', u.name,
        'description', u.description,
        'effect_label', u.effect_label,
        'level', u.level,
        'cost', c.cost,
        'affordable', v_player.bamboo >= c.cost
      ) order by u.sort_order), '[]'::jsonb)
      from (values
        ('tap_power', 'Gentle paw', 'Earn a little more with every tap.', '+1 bamboo per tap', v_player.tap_power_level, 100::bigint, 1),
        ('max_energy', 'Room to roam', 'Keep more energy in your paws.', '+250 max energy', v_player.max_energy_level, 100::bigint, 2),
        ('energy_regen', 'Zen recharge', 'Get your energy back a little faster.', '+1 energy per minute', v_player.energy_regen_level, 150::bigint, 3),
        ('passive_income', 'Bamboo breeze', 'Let your grove grow while you rest.', '+25 bamboo per hour', v_player.passive_income_level, 200::bigint, 4)
      ) as u(upgrade_key, name, description, effect_label, level, base_cost, sort_order)
      cross join lateral (
        select ceil(u.base_cost * power(1.65::numeric, u.level))::bigint as cost
      ) c
    ),
    'friends', case
      when v_include_social then jsonb_build_object(
        'count', (select count(*) from public.pandazen_referrals where referrer_telegram_id = p_telegram_id),
        'bamboo_earned', coalesce((
          select sum(reward_each) from public.pandazen_referrals where referrer_telegram_id = p_telegram_id
        ), 0),
        'list', coalesce((
          select jsonb_agg(jsonb_build_object(
            'name', coalesce(fp.first_name, 'Panda friend'),
            'level', public.pandazen_level_name(fp.bamboo),
            'reward', r.reward_each,
            'joined_at', r.created_at
          ) order by r.created_at desc)
          from (
            select referred_telegram_id, reward_each, created_at
            from public.pandazen_referrals
            where referrer_telegram_id = p_telegram_id
            order by created_at desc
            limit 20
          ) r
          join public.pandazen_players fp on fp.telegram_id = r.referred_telegram_id
        ), '[]'::jsonb)
      )
      else null
    end,
    'leaderboard', case
      when v_include_social then (
        select coalesce(jsonb_agg(jsonb_build_object(
          'rank', ranked.rank,
          'name', ranked.first_name,
          'level', public.pandazen_level_name(ranked.bamboo),
          'bamboo', ranked.bamboo,
          'avatar_emoji', '🐼',
          'is_you', ranked.telegram_id = p_telegram_id
        ) order by ranked.rank), '[]'::jsonb)
        from (
          select
            top_players.telegram_id,
            top_players.first_name,
            top_players.bamboo,
            row_number() over (order by top_players.bamboo desc, top_players.created_at asc) as rank
          from (
            select players.telegram_id,
              players.first_name,
              players.bamboo,
              players.created_at
            from public.pandazen_players players
            order by players.bamboo desc, players.created_at asc
            limit 10
          ) top_players
        ) ranked
      )
      else null
    end
  );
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
begin
  if p_action is null or p_action not in ('get_dashboard', 'create_task', 'toggle_task', 'delete_task') then
    raise exception 'Unknown admin action' using errcode = '22023';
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
      if v_action_url is null or v_action_url !~* '^https?://.+' then
        raise exception 'Link tasks require a valid http:// or https:// URL' using errcode = '22023';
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
    if not (p_payload ? 'is_active') then
      raise exception 'is_active is required' using errcode = '22023';
    end if;
    v_is_active := (p_payload ->> 'is_active')::boolean;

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

  return jsonb_build_object(
    'stats', jsonb_build_object(
      'total_users', (select count(*) from public.pandazen_players),
      'active_15m', (select count(*) from public.pandazen_players where last_active_at >= v_now - interval '15 minutes'),
      'active_24h', (select count(*) from public.pandazen_players where last_active_at >= v_now - interval '24 hours'),
      'active_7d', (select count(*) from public.pandazen_players where last_active_at >= v_now - interval '7 days'),
      'new_today', (select count(*) from public.pandazen_players where created_at >= v_today_start),
      'daily_claims_today', (select count(*) from public.pandazen_players where last_daily_claim = v_today),
      'total_bamboo', coalesce((select sum(bamboo) from public.pandazen_players), 0),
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
          when t.task_type = 'link' then (select count(*) from public.pandazen_task_claims c where c.task_key = t.task_key)
          else (select count(*) from public.pandazen_mission_progress mp where mp.mission_key = t.task_key and mp.claimed_at is not null)
        end
      ) order by t.sort_order asc, t.created_at asc)
      from public.pandazen_tasks t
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
          v_search is null
          or first_name ilike '%' || v_search || '%'
          or coalesce(username, '') ilike '%' || v_search || '%'
          or telegram_id::text like '%' || v_search || '%'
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

revoke all on function public.pandazen_action(bigint, text, text, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.pandazen_action(bigint, text, text, text, text, text, jsonb) to service_role;

revoke all on function public.pandazen_admin_action(text, jsonb) from public, anon, authenticated;
grant execute on function public.pandazen_admin_action(text, jsonb) to service_role;
