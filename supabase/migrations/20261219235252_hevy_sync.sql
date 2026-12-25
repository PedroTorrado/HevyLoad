alter table public.workouts add column if not exists hevy_updated_at timestamptz;

create unique index if not exists workouts_user_hevy_workout_id_key
    on public.workouts (user_id, hevy_workout_id)
    where hevy_workout_id is not null;

create table if not exists public.sync_runs (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    source text not null default 'hevy' check (source in ('hevy', 'csv')),
    status text not null default 'running' check (status in ('running', 'succeeded', 'failed')),
    started_at timestamptz not null default now(),
    finished_at timestamptz,
    cursor_updated_at timestamptz,
    workouts_seen integer not null default 0,
    workouts_added integer not null default 0,
    workouts_updated integer not null default 0,
    workouts_backfilled integer not null default 0,
    error text
);

create index if not exists sync_runs_user_source_started_idx
    on public.sync_runs (user_id, source, started_at desc);

alter table public.sync_runs enable row level security;

create policy "Users can view their sync runs"
    on public.sync_runs for select
    using ((select auth.uid()) = user_id);

create policy "Users can add their sync runs"
    on public.sync_runs for insert
    with check ((select auth.uid()) = user_id);

create policy "Users can update their sync runs"
    on public.sync_runs for update
    using ((select auth.uid()) = user_id)
    with check ((select auth.uid()) = user_id);

create or replace function public.hevy_sync_upsert_workout(p_user_id uuid, p_workout jsonb)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_hevy_id text := nullif(btrim(p_workout ->> 'id'), '');
    v_updated timestamptz := nullif(p_workout ->> 'updated_at', '')::timestamptz;
    v_start timestamptz := nullif(p_workout ->> 'start_time', '')::timestamptz;
    v_end timestamptz := nullif(p_workout ->> 'end_time', '')::timestamptz;
    v_title text := coalesce(nullif(btrim(p_workout ->> 'title'), ''), 'Workout');
    v_description text := coalesce(p_workout ->> 'description', '');
    v_workout_id uuid;
    v_existing_updated timestamptz;
    v_result text;
    v_exercise jsonb;
    v_exercise_id uuid;
    v_name text;
begin
    if p_user_id is null then
        raise exception 'p_user_id is required';
    end if;
    if auth.uid() is not null and auth.uid() <> p_user_id then
        raise exception 'not allowed to sync for another user' using errcode = '42501';
    end if;
    if v_hevy_id is null or v_start is null or v_updated is null then
        raise exception 'Hevy workout needs id, start_time and updated_at';
    end if;

    select w.id, w.hevy_updated_at into v_workout_id, v_existing_updated
    from public.workouts w
    where w.user_id = p_user_id and w.hevy_workout_id = v_hevy_id;

    if found then
        if v_existing_updated is not null and v_existing_updated >= v_updated then
            return 'unchanged';
        end if;
        update public.workouts
        set title = v_title, description = v_description, start_time = v_start, end_time = v_end,
            hevy_updated_at = v_updated
        where id = v_workout_id;
        delete from public.sets where workout_id = v_workout_id;
        v_result := 'updated';
    else
        select w.id into v_workout_id
        from public.workouts w
        where w.user_id = p_user_id
          and w.hevy_workout_id is null
          and w.start_time between v_start - interval '60 seconds' and v_start + interval '60 seconds'
        order by (w.title = v_title) desc, abs(extract(epoch from w.start_time - v_start))
        limit 1;

        if found then
            update public.workouts
            set hevy_workout_id = v_hevy_id, hevy_updated_at = v_updated
            where id = v_workout_id;
            return 'backfilled';
        end if;

        insert into public.workouts (user_id, hevy_workout_id, hevy_updated_at, title, description, start_time, end_time)
        values (p_user_id, v_hevy_id, v_updated, v_title, v_description, v_start, v_end)
        returning id into v_workout_id;
        v_result := 'inserted';
    end if;

    for v_exercise in select value from jsonb_array_elements(coalesce(p_workout -> 'exercises', '[]'::jsonb)) loop
        v_name := btrim(v_exercise ->> 'title');
        continue when v_name is null or v_name = '';

        insert into public.exercises (user_id, name) values (p_user_id, v_name)
        on conflict (user_id, name) do nothing;
        select e.id into v_exercise_id from public.exercises e where e.user_id = p_user_id and e.name = v_name;

        insert into public.sets (workout_id, exercise_id, user_id, weight_kg, reps, distance_km, duration_s, rpe, set_order, set_type)
        select v_workout_id,
               v_exercise_id,
               p_user_id,
               coalesce((s ->> 'weight_kg')::double precision, 0),
               coalesce(round((s ->> 'reps')::numeric)::integer, 0),
               (s ->> 'distance_meters')::double precision / 1000,
               round((s ->> 'duration_seconds')::numeric)::integer,
               (s ->> 'rpe')::double precision,
               coalesce((s ->> 'index')::integer, 0),
               coalesce(nullif(s ->> 'type', ''), 'normal')
        from jsonb_array_elements(coalesce(v_exercise -> 'sets', '[]'::jsonb)) as s;
    end loop;

    return v_result;
end;
$$;

revoke execute on function public.hevy_sync_upsert_workout(uuid, jsonb) from public, anon, authenticated;