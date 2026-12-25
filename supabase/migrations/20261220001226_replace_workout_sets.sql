create or replace function public.replace_workout_sets(p_items jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_uid uuid := auth.uid();
    v_item jsonb;
    v_workout_id uuid;
    v_count integer := 0;
begin
    if v_uid is null then
        raise exception 'sign-in required' using errcode = '42501';
    end if;

    for v_item in select value from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
        v_workout_id := (v_item ->> 'workout_id')::uuid;
        if not exists (select 1 from public.workouts w where w.id = v_workout_id and w.user_id = v_uid) then
            raise exception 'workout % not found', v_workout_id using errcode = '42501';
        end if;

        delete from public.sets where workout_id = v_workout_id and user_id = v_uid;

        insert into public.sets (workout_id, exercise_id, user_id, weight_kg, reps, distance_km, duration_s, rpe, set_order, set_type)
        select v_workout_id,
               (s ->> 'exercise_id')::uuid,
               v_uid,
               coalesce((s ->> 'weight_kg')::double precision, 0),
               coalesce((s ->> 'reps')::integer, 0),
               (s ->> 'distance_km')::double precision,
               (s ->> 'duration_s')::integer,
               (s ->> 'rpe')::double precision,
               coalesce((s ->> 'set_order')::integer, 0),
               coalesce(nullif(s ->> 'set_type', ''), 'normal')
        from jsonb_array_elements(coalesce(v_item -> 'sets', '[]'::jsonb)) as s;

        v_count := v_count + 1;
    end loop;

    return v_count;
end;
$$;

revoke execute on function public.replace_workout_sets(jsonb) from public, anon;
grant execute on function public.replace_workout_sets(jsonb) to authenticated;