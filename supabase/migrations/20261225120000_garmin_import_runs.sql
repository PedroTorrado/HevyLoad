-- Lets the HevyLoad server save Garmin runs without a key to the whole database. Its key can only call this function.
-- Only the key's SHA-256 is kept here; server/setup.sh prints the line that adds it.
create schema if not exists private;
revoke all on schema private from public;

create table private.server_keys (
    hash bytea primary key,
    created_at timestamptz not null default now()
);

create function public.garmin_import_runs(p_key text, p_user uuid, p_runs jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
    r jsonb;
    v_exercise uuid;
    v_workout uuid;
    v_added integer := 0;
begin
    if not exists (select 1 from private.server_keys where hash = sha256(convert_to(p_key, 'UTF8'))) then
        raise exception 'Not allowed' using errcode = '42501';
    end if;
    if jsonb_typeof(p_runs) is distinct from 'array' or jsonb_array_length(p_runs) > 200 then
        raise exception 'Expected up to 200 runs' using errcode = '22023';
    end if;
    -- One import at a time for each person, so two at once can't both add the same run.
    perform pg_advisory_xact_lock(hashtextextended('garmin_import_runs:' || p_user, 0));

    insert into public.exercises (user_id, name) values (p_user, 'Running') on conflict (user_id, name) do nothing;
    select id into v_exercise from public.exercises where user_id = p_user and name = 'Running';

    for r in select value from jsonb_array_elements(p_runs) order by value ->> 'start_time' loop
        -- Skip a run imported before, or one that Hevy, Strava or a file already covers.
        continue when exists (
            select 1 from public.workouts w
            where w.user_id = p_user
              and (w.activity_data ->> 'garminId' = r -> 'activity_data' ->> 'garminId'
                   or (w.start_time < (r ->> 'end_time')::timestamptz
                       and coalesce(w.end_time, w.start_time + interval '1 minute') > (r ->> 'start_time')::timestamptz
                       and exists (select 1 from public.sets s join public.exercises e on e.id = s.exercise_id
                                   where s.workout_id = w.id and s.distance_km > 0
                                     and e.name ~* '(^|[^a-z])(run|running|jog|jogging|treadmill|corrida)([^a-z]|$)'))));

        insert into public.workouts (user_id, title, start_time, end_time, description, activity_data)
        values (p_user, r ->> 'title', (r ->> 'start_time')::timestamptz, (r ->> 'end_time')::timestamptz, 'Imported from Garmin', r -> 'activity_data')
        returning id into v_workout;
        insert into public.sets (workout_id, exercise_id, user_id, weight_kg, reps, distance_km, duration_s, set_order, set_type)
        values (v_workout, v_exercise, p_user, 0, 0, (r -> 'activity_data' ->> 'distanceKm')::double precision,
                (r -> 'activity_data' ->> 'durationSeconds')::integer, 0, 'normal');
        v_added := v_added + 1;
    end loop;
    return v_added;
end;
$$;

-- The server has no user to sign in as, so it calls this as "anon"; the key is what lets it through.
revoke all on function public.garmin_import_runs(text, uuid, jsonb) from public, authenticated;
grant execute on function public.garmin_import_runs(text, uuid, jsonb) to anon;
