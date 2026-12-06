create table if not exists public.clubs (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 60),
  join_code text not null unique default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.club_members (
  club_id uuid not null references public.clubs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'coach' check (role in ('owner', 'coach')),
  created_at timestamptz not null default now(),
  primary key (club_id, user_id),
  unique (user_id)
);

create table if not exists public.players (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 60),
  jersey_number integer check (jersey_number between 1 and 99),
  archived_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index if not exists players_club_jersey_number_unique
  on public.players (club_id, jersey_number)
  where jersey_number is not null and archived_at is null;

create table if not exists public.games (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 80),
  status text not null default 'setup' check (status in ('setup', 'live', 'ended')),
  half_minutes integer not null default 45 check (half_minutes between 1 and 120),
  halves integer not null default 2 check (halves between 1 and 4),
  current_half integer not null default 1 check (current_half between 1 and 4 and current_half <= halves),
  elapsed_seconds integer not null default 0 check (elapsed_seconds >= 0),
  club_score integer not null default 0 check (club_score >= 0),
  opponent_score integer not null default 0 check (opponent_score >= 0),
  clock_started_at timestamptz,
  formation text not null default '4-3-3' check (formation ~ '^[1-9][0-9]?(-[1-9][0-9]?){2,3}$'),
  check (status = 'live' or clock_started_at is null),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.game_players (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete restrict,
  status text not null default 'bench' check (status in ('on', 'bench')),
  is_starter boolean not null default false,
  has_played boolean not null default false,
  slot_key text,
  position text,
  played_seconds integer not null default 0 check (played_seconds >= 0),
  bench_seconds integer not null default 0 check (bench_seconds >= 0),
  position_seconds jsonb not null default '{}'::jsonb,
  segment_since integer,
  bench_since integer,
  created_at timestamptz not null default now(),
  unique (game_id, player_id)
);

create table if not exists public.live_player_assignments (
  player_id uuid primary key references public.players(id) on delete cascade,
  game_id uuid not null references public.games(id) on delete cascade,
  unique (game_id, player_id)
);

create table if not exists public.game_events (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  kind text not null check (kind in ('substitution', 'position', 'formation', 'kickoff', 'half_time', 'full_time', 'goal')),
  elapsed_seconds integer not null default 0,
  details jsonb not null default '{}'::jsonb,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

alter table public.games add column if not exists club_score integer not null default 0 check (club_score >= 0);
alter table public.games add column if not exists opponent_score integer not null default 0 check (opponent_score >= 0);
do $$
declare
  constraint_row record;
begin
  for constraint_row in
    select conname
    from pg_constraint
    where conrelid = 'public.games'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ~* 'elapsed_seconds'
      and pg_get_constraintdef(oid) ~* 'half_minutes'
      and pg_get_constraintdef(oid) ~* 'halves'
  loop
    execute format('alter table public.games drop constraint %I', constraint_row.conname);
  end loop;
end;
$$;
alter table public.games drop constraint if exists games_elapsed_seconds_check;
alter table public.games add constraint games_elapsed_seconds_check check (elapsed_seconds >= 0);
alter table public.game_events drop constraint if exists game_events_kind_check;
alter table public.game_events add constraint game_events_kind_check
  check (kind in ('substitution', 'position', 'formation', 'kickoff', 'half_time', 'full_time', 'goal'));

create index if not exists games_club_created_idx on public.games (club_id, created_at desc);
create index if not exists game_players_game_idx on public.game_players (game_id);
create index if not exists game_players_player_idx on public.game_players (player_id);
create index if not exists game_events_game_created_idx on public.game_events (game_id, created_at desc);

create or replace function public.is_club_member(target_club_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.club_members
    where club_id = target_club_id and user_id = auth.uid()
  );
$$;

create or replace function public.is_game_member(target_game_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.games g
    join public.club_members cm on cm.club_id = g.club_id
    where g.id = target_game_id and cm.user_id = auth.uid()
  );
$$;

create or replace function public.can_add_game_player(target_game_id uuid, target_player_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.games target_game
    join public.players target_player on target_player.club_id = target_game.club_id
    where target_game.id = target_game_id
      and target_player.id = target_player_id
      and target_player.archived_at is null
  )
  and not exists (
    select 1
    from public.live_player_assignments assignment
    where assignment.player_id = target_player_id
      and assignment.game_id <> target_game_id
  );
$$;

create or replace function public.reserve_live_game_players()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.status = 'live' and old.status <> 'live' then
    insert into public.live_player_assignments (player_id, game_id)
    select player_id, new.id
    from public.game_players
    where game_id = new.id
    on conflict (player_id) do nothing;

    if exists (
      select 1 from public.live_player_assignments
      where game_id <> new.id
        and player_id in (select player_id from public.game_players where game_id = new.id)
    ) then
      raise exception 'A player is already assigned to another live game.';
    end if;
  elsif new.status <> 'live' and old.status = 'live' then
    delete from public.live_player_assignments where game_id = new.id;
  end if;
  return new;
end;
$$;

create or replace function public.reserve_new_live_game_player()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from public.games where id = new.game_id and status = 'live') then
    insert into public.live_player_assignments (player_id, game_id)
    values (new.player_id, new.game_id)
    on conflict (player_id) do nothing;

    if exists (
      select 1 from public.live_player_assignments
      where player_id = new.player_id and game_id <> new.game_id
    ) then
      raise exception 'A player is already assigned to another live game.';
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.release_live_game_player()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  delete from public.live_player_assignments
  where game_id = old.game_id and player_id = old.player_id;
  return old;
end;
$$;

create or replace function public.protect_played_game_player()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' and old.has_played then
    if current_setting('touchline.deleting_game', true) is distinct from old.game_id::text then
      raise exception 'A player who has played cannot be removed from the match.';
    end if;
  end if;
  if tg_op = 'UPDATE' and old.has_played and not new.has_played then
    raise exception 'A player who has played cannot be marked as unused.';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create or replace function public.delete_game(target_game_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  target_game public.games;
begin
  if auth.uid() is null or not public.is_game_member(target_game_id) then
    raise exception 'You are not a coach in this game’s club.';
  end if;

  select * into target_game
  from public.games
  where id = target_game_id
  for update;
  if target_game.id is null then
    return false;
  end if;

  perform set_config('touchline.deleting_game', target_game_id::text, true);
  delete from public.games where id = target_game_id;
  return found;
end;
$$;

create or replace function public.protect_active_match_player_archive()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if old.archived_at is null and new.archived_at is not null and exists (
    select 1
    from public.game_players gp
    join public.games g on g.id = gp.game_id
    where gp.player_id = old.id and g.status <> 'ended'
  ) then
    raise exception 'Remove this player from every active match before archiving them.';
  end if;
  return new;
end;
$$;

create or replace function public.start_game(target_game_id uuid, starting_assignments jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  target_game public.games;
  assignment jsonb;
  assignment_count integer;
  expected_slots integer;
begin
  if auth.uid() is null or not public.is_game_member(target_game_id) then
    raise exception 'You are not a coach in this game’s club.';
  end if;
  if starting_assignments is null or jsonb_typeof(starting_assignments) <> 'array' then
    raise exception 'Starting positions are required.';
  end if;

  select * into target_game from public.games where id = target_game_id for update;
  if target_game.status <> 'setup' then
    raise exception 'This game has already started.';
  end if;

  assignment_count := jsonb_array_length(starting_assignments);
  select 1 + sum(value::integer)
  into expected_slots
  from unnest(string_to_array(target_game.formation, '-')) as formation_counts(value);
  if assignment_count <> expected_slots then
    raise exception 'The number of starting positions does not match the formation.';
  end if;
  if assignment_count <> (
    select count(*) from public.game_players where game_id = target_game_id and is_starter
  ) then
    raise exception 'Choose the exact starting lineup before kick-off.';
  end if;
  if (
    select count(distinct value->>'player_id')
    from jsonb_array_elements(starting_assignments)
  ) <> assignment_count then
    raise exception 'A player cannot fill more than one starting position.';
  end if;
  if (
    select count(distinct value->>'slot_key')
    from jsonb_array_elements(starting_assignments)
  ) <> assignment_count then
    raise exception 'A position cannot be used more than once.';
  end if;

  for assignment in select value from jsonb_array_elements(starting_assignments)
  loop
    update public.game_players
    set status = 'on',
        has_played = true,
        slot_key = assignment->>'slot_key',
        position = assignment->>'position',
        segment_since = 0,
        bench_since = null
    where game_id = target_game_id
      and player_id = (assignment->>'player_id')::uuid
      and is_starter;

    if not found then
      raise exception 'The starting lineup changed. Refresh and try again.';
    end if;
  end loop;

  update public.game_players
  set bench_since = 0
  where game_id = target_game_id and status = 'bench' and not is_starter;

  update public.games
  set status = 'live', current_half = 1, elapsed_seconds = 0, clock_started_at = now()
  where id = target_game_id;

  insert into public.game_events (game_id, kind, elapsed_seconds, details, created_by)
  values (target_game_id, 'kickoff', 0, '{"label":"Kick-off"}'::jsonb, auth.uid());
end;
$$;

create or replace function public.pause_game_half(target_game_id uuid, expected_half integer)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  target_game public.games;
  boundary_seconds integer;
begin
  if auth.uid() is null or not public.is_game_member(target_game_id) then
    raise exception 'You are not a coach in this game’s club.';
  end if;

  select * into target_game from public.games where id = target_game_id for update;
  if target_game.status <> 'live'
    or target_game.clock_started_at is null
    or target_game.current_half <> expected_half
    or target_game.current_half >= target_game.halves then
    return false;
  end if;

  boundary_seconds := target_game.current_half * target_game.half_minutes * 60;
  update public.games
  set elapsed_seconds = boundary_seconds, clock_started_at = null
  where id = target_game_id;

  insert into public.game_events (game_id, kind, elapsed_seconds, details, created_by)
  values (target_game_id, 'half_time', boundary_seconds, '{"label":"Half-time"}'::jsonb, auth.uid());
  return true;
end;
$$;

create or replace function public.finish_game(target_game_id uuid, final_elapsed_seconds integer, event_label text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  target_game public.games;
  entry public.game_players;
  segment_seconds integer;
  updated_positions jsonb;
begin
  if auth.uid() is null or not public.is_game_member(target_game_id) then
    raise exception 'You are not a coach in this game’s club.';
  end if;

  select * into target_game from public.games where id = target_game_id for update;
  if target_game.status <> 'live' then
    return false;
  end if;
  if final_elapsed_seconds < target_game.elapsed_seconds then
    raise exception 'The final match time cannot be earlier than the saved game time.';
  end if;

  for entry in select * from public.game_players where game_id = target_game_id
  loop
    if entry.status = 'on' then
      segment_seconds := case
        when entry.segment_since is null then 0
        else greatest(0, final_elapsed_seconds - entry.segment_since)
      end;
      updated_positions := coalesce(entry.position_seconds, '{}'::jsonb);
      if entry.position is not null and segment_seconds > 0 then
        updated_positions := jsonb_set(
          updated_positions,
          array[entry.position],
          to_jsonb(coalesce((updated_positions->>entry.position)::integer, 0) + segment_seconds),
          true
        );
      end if;
      update public.game_players
      set played_seconds = entry.played_seconds + segment_seconds,
          position_seconds = updated_positions,
          segment_since = null
      where id = entry.id;
    else
      segment_seconds := case
        when entry.bench_since is null then 0
        else greatest(0, final_elapsed_seconds - entry.bench_since)
      end;
      update public.game_players
      set bench_seconds = entry.bench_seconds + segment_seconds,
          bench_since = null
      where id = entry.id;
    end if;
  end loop;

  update public.games
  set status = 'ended', elapsed_seconds = final_elapsed_seconds, clock_started_at = null
  where id = target_game_id;

  insert into public.game_events (game_id, kind, elapsed_seconds, details, created_by)
  values (target_game_id, 'full_time', final_elapsed_seconds, jsonb_build_object('label', event_label), auth.uid());
  return true;
end;
$$;

create or replace function public.record_goal(
  target_game_id uuid,
  scoring_team text,
  scorer_player_id uuid,
  goal_elapsed_seconds integer
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  target_game public.games;
  scorer_id uuid;
  scorer_name text;
  scorer_position text;
begin
  if auth.uid() is null or not public.is_game_member(target_game_id) then
    raise exception 'You are not a coach in this game’s club.';
  end if;
  if scoring_team is null or scoring_team not in ('club', 'opponent') then
    raise exception 'Choose the club or opposition as the scoring team.';
  end if;

  select * into target_game from public.games where id = target_game_id for update;
  if target_game.status <> 'live' then
    raise exception 'Goals can only be recorded while the game is live.';
  end if;
  if goal_elapsed_seconds < 0 then
    raise exception 'The goal time cannot be negative.';
  end if;

  if scoring_team = 'club' then
    select p.id, p.name, gp.position
    into scorer_id, scorer_name, scorer_position
    from public.game_players gp
    join public.players p on p.id = gp.player_id
    where gp.game_id = target_game_id
      and gp.player_id = scorer_player_id
      and gp.status = 'on'
    for update of gp;
    if scorer_id is null then
      raise exception 'Choose a player currently on the pitch as scorer.';
    end if;
    update public.games set club_score = club_score + 1 where id = target_game_id;
    insert into public.game_events (game_id, kind, elapsed_seconds, details, created_by, created_at)
    values (
      target_game_id,
      'goal',
      goal_elapsed_seconds,
      jsonb_build_object(
        'team', scoring_team,
        'player_id', scorer_id,
        'player_name', scorer_name,
        'position', scorer_position
      ),
      auth.uid(),
      clock_timestamp()
    );
  else
    if scorer_player_id is not null then
      raise exception 'An opposition goal does not have a club scorer.';
    end if;
    update public.games set opponent_score = opponent_score + 1 where id = target_game_id;
    insert into public.game_events (game_id, kind, elapsed_seconds, details, created_by, created_at)
    values (target_game_id, 'goal', goal_elapsed_seconds, jsonb_build_object('team', scoring_team), auth.uid(), clock_timestamp());
  end if;
end;
$$;

create or replace function public.undo_latest_goal(target_game_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  target_game public.games;
  latest_goal public.game_events;
begin
  if auth.uid() is null or not public.is_game_member(target_game_id) then
    raise exception 'You are not a coach in this game’s club.';
  end if;

  select * into target_game from public.games where id = target_game_id for update;
  select * into latest_goal
  from public.game_events
  where game_id = target_game_id and kind = 'goal'
  order by created_at desc, id desc
  limit 1
  for update;
  if latest_goal.id is null then
    return false;
  end if;

  if latest_goal.details->>'team' = 'club' then
    update public.games set club_score = greatest(0, club_score - 1) where id = target_game_id;
  else
    update public.games set opponent_score = greatest(0, opponent_score - 1) where id = target_game_id;
  end if;
  delete from public.game_events where id = latest_goal.id;
  return true;
end;
$$;

drop trigger if exists games_reserve_live_players on public.games;
create trigger games_reserve_live_players
  after update of status on public.games
  for each row execute function public.reserve_live_game_players();

drop trigger if exists game_players_reserve_live_player on public.game_players;
create trigger game_players_reserve_live_player
  after insert on public.game_players
  for each row execute function public.reserve_new_live_game_player();

drop trigger if exists game_players_release_live_player on public.game_players;
create trigger game_players_release_live_player
  after delete on public.game_players
  for each row execute function public.release_live_game_player();

drop trigger if exists game_players_protect_played on public.game_players;
create trigger game_players_protect_played
  before update or delete on public.game_players
  for each row execute function public.protect_played_game_player();

drop trigger if exists players_protect_active_match_archive on public.players;
create trigger players_protect_active_match_archive
  before update of archived_at on public.players
  for each row execute function public.protect_active_match_player_archive();

create or replace function public.create_club(club_name text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  new_club public.clubs;
begin
  if auth.uid() is null then
    raise exception 'Sign in before creating a club.';
  end if;

  insert into public.clubs (name, created_by)
  values (trim(club_name), auth.uid())
  returning * into new_club;

  insert into public.club_members (club_id, user_id, role)
  values (new_club.id, auth.uid(), 'owner');

  return to_jsonb(new_club);
end;
$$;

create or replace function public.join_club_by_code(invite_code text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  target_club public.clubs;
begin
  if auth.uid() is null then
    raise exception 'Sign in before joining a club.';
  end if;

  select * into target_club
  from public.clubs
  where join_code = upper(trim(invite_code));

  if target_club.id is null then
    raise exception 'That coach invite code was not found.';
  end if;

  insert into public.club_members (club_id, user_id, role)
  values (target_club.id, auth.uid(), 'coach')
  on conflict (user_id) do update set club_id = excluded.club_id;

  return to_jsonb(target_club);
end;
$$;

revoke all on function public.create_club(text) from public;
revoke all on function public.join_club_by_code(text) from public;
revoke all on function public.start_game(uuid, jsonb) from public;
revoke all on function public.pause_game_half(uuid, integer) from public;
revoke all on function public.finish_game(uuid, integer, text) from public;
revoke all on function public.record_goal(uuid, text, uuid, integer) from public;
revoke all on function public.undo_latest_goal(uuid) from public;
revoke all on function public.delete_game(uuid) from public;
grant execute on function public.create_club(text) to authenticated;
grant execute on function public.join_club_by_code(text) to authenticated;
grant execute on function public.start_game(uuid, jsonb) to authenticated;
grant execute on function public.pause_game_half(uuid, integer) to authenticated;
grant execute on function public.finish_game(uuid, integer, text) to authenticated;
grant execute on function public.record_goal(uuid, text, uuid, integer) to authenticated;
grant execute on function public.undo_latest_goal(uuid) to authenticated;
grant execute on function public.delete_game(uuid) to authenticated;
grant execute on function public.is_club_member(uuid) to authenticated;
grant execute on function public.is_game_member(uuid) to authenticated;
grant execute on function public.can_add_game_player(uuid, uuid) to authenticated;

grant usage on schema public to authenticated;
grant select on public.clubs, public.club_members to authenticated;
grant select, insert, update, delete on public.players, public.game_players to authenticated;
grant select, insert, update on public.games to authenticated;
revoke delete on public.games from authenticated;
grant select, insert on public.game_events to authenticated;

alter table public.clubs enable row level security;
alter table public.club_members enable row level security;
alter table public.players enable row level security;
alter table public.games enable row level security;
alter table public.game_players enable row level security;
alter table public.game_events enable row level security;
alter table public.live_player_assignments enable row level security;

drop policy if exists "Club members can read their club" on public.clubs;
create policy "Club members can read their club" on public.clubs
  for select to authenticated using (public.is_club_member(id));

drop policy if exists "Coaches can read club members" on public.club_members;
create policy "Coaches can read club members" on public.club_members
  for select to authenticated using (user_id = auth.uid() or public.is_club_member(club_id));

drop policy if exists "Club members can manage players" on public.players;
create policy "Club members can manage players" on public.players
  for all to authenticated
  using (public.is_club_member(club_id))
  with check (public.is_club_member(club_id));

drop policy if exists "Club members can manage games" on public.games;
create policy "Club members can manage games" on public.games
  for all to authenticated
  using (public.is_club_member(club_id))
  with check (public.is_club_member(club_id));

drop policy if exists "Club members can manage match players" on public.game_players;
drop policy if exists "Club members can read match players" on public.game_players;
drop policy if exists "Club members can add match players" on public.game_players;
drop policy if exists "Club members can update match players" on public.game_players;
drop policy if exists "Club members can remove unused match players" on public.game_players;
create policy "Club members can read match players" on public.game_players
  for select to authenticated using (public.is_game_member(game_id));
create policy "Club members can add match players" on public.game_players
  for insert to authenticated
  with check (public.is_game_member(game_id) and public.can_add_game_player(game_id, player_id));
create policy "Club members can update match players" on public.game_players
  for update to authenticated
  using (public.is_game_member(game_id))
  with check (public.is_game_member(game_id) and public.can_add_game_player(game_id, player_id));
create policy "Club members can remove unused match players" on public.game_players
  for delete to authenticated
  using (public.is_game_member(game_id) and not has_played);

drop policy if exists "Club members can read match events" on public.game_events;
create policy "Club members can read match events" on public.game_events
  for select to authenticated using (public.is_game_member(game_id));

drop policy if exists "Club members can record match events" on public.game_events;
create policy "Club members can record match events" on public.game_events
  for insert to authenticated with check (public.is_game_member(game_id) and created_by = auth.uid());

do $$
begin
  begin alter publication supabase_realtime add table public.games; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.players; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.game_players; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.game_events; exception when duplicate_object then null; end;
end;
$$;
