create or replace function public.pandazen_level_name(p_bamboo bigint)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select case
    when p_bamboo >= 1000000 then 'Panda King'
    when p_bamboo >= 750000 then 'Imperial Panda'
    when p_bamboo >= 550000 then 'Celestial Sage'
    when p_bamboo >= 380000 then 'Lotus Sovereign'
    when p_bamboo >= 250000 then 'Grand Sensei'
    when p_bamboo >= 160000 then 'Astral Sensei'
    when p_bamboo >= 100000 then 'Panda Master'
    when p_bamboo >= 65000 then 'Zen Guardian'
    when p_bamboo >= 40000 then 'Moonlight Monk'
    when p_bamboo >= 25000 then 'Shadow Striker'
    when p_bamboo >= 16000 then 'Iron Paw'
    when p_bamboo >= 10000 then 'Kung Fu Panda'
    when p_bamboo >= 6000 then 'Bamboo Acolyte'
    when p_bamboo >= 3500 then 'Dojo Initiate'
    when p_bamboo >= 2000 then 'Jade Nibbler'
    when p_bamboo >= 1000 then 'Bamboo Eater'
    when p_bamboo >= 700 then 'Grove Explorer'
    when p_bamboo >= 400 then 'Sprout Seeker'
    when p_bamboo >= 150 then 'Dewdrop Cub'
    else 'Baby Panda'
  end;
$$;

revoke all on function public.pandazen_level_name(bigint) from public, anon, authenticated;
grant execute on function public.pandazen_level_name(bigint) to service_role;
