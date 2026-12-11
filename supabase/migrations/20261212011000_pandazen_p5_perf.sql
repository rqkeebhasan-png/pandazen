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
  v_mission_goal integer;
  v_mission_reward bigint;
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
        values (v_referrer_id, v_today, 'daily_invite', 1)
        on conflict (telegram_id, mission_date, mission_key) do update
        set progress = 1;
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
    values (p_telegram_id, v_today, 'daily_taps', least(25, v_applied_taps))
    on conflict (telegram_id, mission_date, mission_key) do update
    set progress = least(25, public.pandazen_mission_progress.progress + v_applied_taps);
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
    values (p_telegram_id, v_today, 'daily_upgrade', 1)
    on conflict (telegram_id, mission_date, mission_key) do update
    set progress = 1;
  elsif p_action = 'claim_mission' then
    v_mission_key := p_payload ->> 'mission_id';

    case v_mission_key
      when 'daily_taps' then
        v_mission_goal := 25;
        v_mission_reward := 50;
      when 'daily_upgrade' then
        v_mission_goal := 1;
        v_mission_reward := 75;
      when 'daily_invite' then
        v_mission_goal := 1;
        v_mission_reward := 100;
      else
        raise exception 'Unknown mission' using errcode = '22023';
    end case;

    update public.pandazen_mission_progress
    set claimed_at = v_now
    where telegram_id = p_telegram_id
      and mission_date = v_today
      and mission_key = v_mission_key
      and progress >= v_mission_goal
      and claimed_at is null;

    if not found then
      raise exception 'Mission reward is unavailable or already collected' using errcode = '22023';
    end if;

    update public.pandazen_players
    set bamboo = v_new_bamboo + v_mission_reward,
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
        'id', m.mission_key,
        'title', m.title,
        'description', m.description,
        'icon', m.icon,
        'progress', coalesce(mp.progress, 0),
        'goal', m.goal,
        'progress_percent', floor(least(100, coalesce(mp.progress, 0)::numeric / m.goal * 100)),
        'reward', m.reward,
        'completed', coalesce(mp.progress, 0) >= m.goal,
        'claimed', mp.claimed_at is not null
      ) order by m.sort_order), '[]'::jsonb)
      from (values
        ('daily_taps', 'Wake up the panda', 'Tap your panda 25 times today.', '✧', 25, 50::bigint, 1),
        ('daily_upgrade', 'A little glow-up', 'Pick up one grove upgrade today.', '↑', 1, 75::bigint, 2),
        ('daily_invite', 'Panda pals', 'Invite a friend to join your grove.', '♡', 1, 100::bigint, 3)
      ) as m(mission_key, title, description, icon, goal, reward, sort_order)
      left join public.pandazen_mission_progress mp
        on mp.telegram_id = p_telegram_id
        and mp.mission_date = v_today
        and mp.mission_key = m.mission_key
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

revoke all on function public.pandazen_action(bigint, text, text, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.pandazen_action(bigint, text, text, text, text, text, jsonb) to service_role;
