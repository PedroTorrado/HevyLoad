-- What a watch says about each day's recovery. Garmin is the only source for now.
create table public.daily_health (
    user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
    day date not null,
    sleep_seconds integer check (sleep_seconds between 0 and 86400),
    deep_seconds integer check (deep_seconds between 0 and 86400),
    rem_seconds integer check (rem_seconds between 0 and 86400),
    resting_hr smallint check (resting_hr between 20 and 200),
    battery_high smallint check (battery_high between 0 and 100),
    battery_low smallint check (battery_low between 0 and 100),
    stress smallint check (stress between 0 and 100),
    vo2max numeric(4, 1) check (vo2max between 10 and 100),
    updated_at timestamptz not null default now(),
    primary key (user_id, day)
);

alter table public.daily_health enable row level security;

create policy "Users can view their daily health"
    on public.daily_health for select to authenticated
    using ((select auth.uid()) = user_id);

create policy "Users can add their daily health"
    on public.daily_health for insert to authenticated
    with check ((select auth.uid()) = user_id);

create policy "Users can update their daily health"
    on public.daily_health for update to authenticated
    using ((select auth.uid()) = user_id)
    with check ((select auth.uid()) = user_id);

create policy "Users can delete their daily health"
    on public.daily_health for delete to authenticated
    using ((select auth.uid()) = user_id);

revoke all on public.daily_health from anon;
grant select, insert, update, delete on public.daily_health to authenticated;

-- Saves what scripts/garmin read for the signed-in person. It runs with their rights, so it can only touch their data.
create function public.garmin_save(p_days jsonb, p_runs jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_user uuid := auth.uid();
    r jsonb;
    v_exercise uuid;
    v_workout uuid;
    v_days integer;
    v_added integer := 0;
begin
    if v_user is null then
        raise exception 'Not signed in' using errcode = '42501';
    end if;
    if jsonb_typeof(p_days) is distinct from 'array' or jsonb_array_length(p_days) > 100
        or jsonb_typeof(p_runs) is distinct from 'array' or jsonb_array_length(p_runs) > 200 then
        raise exception 'Expected up to 100 days and 200 runs' using errcode = '22023';
    end if;
    -- One save at a time for each person, so two at once can't both add the same run.
    perform pg_advisory_xact_lock(hashtextextended('garmin_import_runs:' || v_user, 0));

    insert into public.daily_health as d (user_id, day, sleep_seconds, deep_seconds, rem_seconds, resting_hr, battery_high, battery_low, stress, vo2max)
    select v_user, x.day, x.sleep_seconds, x.deep_seconds, x.rem_seconds, x.resting_hr, x.battery_high, x.battery_low, x.stress, x.vo2max
    from jsonb_to_recordset(p_days) as x(day date, sleep_seconds integer, deep_seconds integer, rem_seconds integer, resting_hr smallint,
                                         battery_high smallint, battery_low smallint, stress smallint, vo2max numeric)
    on conflict (user_id, day) do update set
        -- A value Garmin no longer gives doesn't erase the saved one.
        sleep_seconds = coalesce(excluded.sleep_seconds, d.sleep_seconds),
        deep_seconds = coalesce(excluded.deep_seconds, d.deep_seconds),
        rem_seconds = coalesce(excluded.rem_seconds, d.rem_seconds),
        resting_hr = coalesce(excluded.resting_hr, d.resting_hr),
        battery_high = coalesce(excluded.battery_high, d.battery_high),
        battery_low = coalesce(excluded.battery_low, d.battery_low),
        stress = coalesce(excluded.stress, d.stress),
        vo2max = coalesce(excluded.vo2max, d.vo2max),
        updated_at = now();
    get diagnostics v_days = row_count;

    for r in select value from jsonb_array_elements(p_runs) order by value ->> 'start_time' loop
        -- A run imported before, or one that Hevy, Strava or a file already covers.
        select w.id into v_workout
        from public.workouts w
        where w.user_id = v_user
          and (w.activity_data ->> 'garminId' = r -> 'activity_data' ->> 'garminId'
               or (w.start_time < (r ->> 'end_time')::timestamptz
                   and coalesce(w.end_time, w.start_time + interval '1 minute') > (r ->> 'start_time')::timestamptz
                   and exists (select 1 from public.sets s join public.exercises e on e.id = s.exercise_id
                               where s.workout_id = w.id and s.distance_km > 0
                                 and e.name ~* '(^|[^a-z])(run|running|jog|jogging|treadmill|corrida)([^a-z]|$)')))
        order by (w.activity_data ->> 'garminId' = r -> 'activity_data' ->> 'garminId') desc nulls last, w.start_time
        limit 1;
        if found then
            -- Only adds the heart rate that is missing.
            update public.workouts w
            set activity_data = jsonb_strip_nulls(jsonb_build_object(
                    'heartRateZones', r -> 'activity_data' -> 'heartRateZones',
                    'averageHeartRate', r -> 'activity_data' -> 'averageHeartRate',
                    'maxHeartRate', r -> 'activity_data' -> 'maxHeartRate'))
                || jsonb_strip_nulls(coalesce(w.activity_data, '{}'))
            where w.id = v_workout and r -> 'activity_data' ? 'heartRateZones' and not coalesce(w.activity_data, '{}') ? 'heartRateZones';
            continue;
        end if;

        if v_exercise is null then
            insert into public.exercises (user_id, name) values (v_user, 'Running') on conflict (user_id, name) do nothing;
            select id into v_exercise from public.exercises where user_id = v_user and name = 'Running';
        end if;
        insert into public.workouts (user_id, title, start_time, end_time, description, activity_data)
        values (v_user, r ->> 'title', (r ->> 'start_time')::timestamptz, (r ->> 'end_time')::timestamptz, 'Imported from Garmin', r -> 'activity_data')
        returning id into v_workout;
        insert into public.sets (workout_id, exercise_id, user_id, weight_kg, reps, distance_km, duration_s, set_order, set_type)
        values (v_workout, v_exercise, v_user, 0, 0, (r -> 'activity_data' ->> 'distanceKm')::double precision,
                (r -> 'activity_data' ->> 'durationSeconds')::integer, 0, 'normal');
        v_added := v_added + 1;
    end loop;
    return jsonb_build_object('days', v_days, 'runs_added', v_added);
end;
$$;

revoke all on function public.garmin_save(jsonb, jsonb) from public, anon;
grant execute on function public.garmin_save(jsonb, jsonb) to authenticated;
