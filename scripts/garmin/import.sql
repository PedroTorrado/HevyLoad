-- Saves the output of "sync.js --print". Replace USER_ID and RUNS_JSON.
-- A run is skipped when it was imported before, or when a run from Hevy, Strava or a file covers the same time.
do $import$
declare
    v_user uuid := 'USER_ID';
    v_runs jsonb := $json$RUNS_JSON$json$;
    r jsonb;
    v_exercise uuid;
    v_workout uuid;
    v_added integer := 0;
begin
    insert into public.exercises (user_id, name) values (v_user, 'Running') on conflict (user_id, name) do nothing;
    select id into v_exercise from public.exercises where user_id = v_user and name = 'Running';

    for r in select value from jsonb_array_elements(v_runs) order by value ->> 'start_time' loop
        continue when exists (
            select 1 from public.workouts w
            where w.user_id = v_user
              and (w.activity_data ->> 'garminId' = r -> 'activity_data' ->> 'garminId'
                   or (w.start_time < (r ->> 'end_time')::timestamptz
                       and coalesce(w.end_time, w.start_time + interval '1 minute') > (r ->> 'start_time')::timestamptz
                       and exists (select 1 from public.sets s join public.exercises e on e.id = s.exercise_id
                                   where s.workout_id = w.id and s.distance_km > 0
                                     and e.name ~* '(^|[^a-z])(run|running|jog|jogging|treadmill|corrida)([^a-z]|$)'))));

        insert into public.workouts (user_id, title, start_time, end_time, description, activity_data)
        values (v_user, r ->> 'title', (r ->> 'start_time')::timestamptz, (r ->> 'end_time')::timestamptz, 'Imported from Garmin', r -> 'activity_data')
        returning id into v_workout;
        insert into public.sets (workout_id, exercise_id, user_id, weight_kg, reps, distance_km, duration_s, set_order, set_type)
        values (v_workout, v_exercise, v_user, 0, 0, (r -> 'activity_data' ->> 'distanceKm')::double precision,
                (r -> 'activity_data' ->> 'durationSeconds')::integer, 0, 'normal');
        v_added := v_added + 1;
    end loop;

    raise notice '% of % runs added', v_added, jsonb_array_length(v_runs);
end $import$;
