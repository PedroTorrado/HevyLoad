-- A mixed session can be done as two workouts: the run recorded by Garmin and the other exercises logged in Hevy.
-- Only sessions that score both parts take a second one: a run with up-to-date steps, plus other exercises.
-- workout_id stays the run, which the plan rules read, and second_workout_id holds the other workout.
alter table public.calendar_sessions
    add column if not exists second_workout_id uuid references public.workouts(id) on delete set null;
create index if not exists calendar_sessions_second_workout_idx on public.calendar_sessions (second_workout_id) where second_workout_id is not null;

-- What was done in these workouts together.
create or replace function public.plan_workouts_profile(p_workout_ids uuid[])
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
    with s as (
        select e.name, st.weight_kg, st.reps, st.distance_km, st.duration_s, coalesce(st.set_type, 'normal') as set_type
        from public.sets st
        join public.exercises e on e.id = st.exercise_id
        where st.workout_id = any(p_workout_ids)
    ), ex as (
        select name,
               public.plan_name_key(name) as key,
               public.plan_name_base(name) as base,
               name ~* '(^|[^a-z])(run|running|jog|jogging|treadmill|corrida)([^a-z]|$)' as is_run,
               count(*) filter (where set_type <> 'warmup') as working_sets,
               max(weight_kg) filter (where set_type <> 'warmup' and coalesce(reps, 0) > 0) as top_weight,
               max(case when set_type <> 'warmup' and reps between 1 and 10 and weight_kg > 0
                        then weight_kg / (1.0278 - 0.0278 * reps) end) as e1rm,
               sum(coalesce(weight_kg, 0) * coalesce(reps, 0)) filter (where set_type <> 'warmup') as volume,
               sum(coalesce(distance_km, 0)) as km,
               sum(coalesce(duration_s, 0)) as seconds
        from s
        group by name
    )
    select jsonb_build_object(
        'exercises', coalesce(jsonb_agg(jsonb_build_object(
            'name', name, 'key', key, 'base', base, 'is_run', is_run,
            'working_sets', working_sets, 'top_weight', top_weight,
            'e1rm', round(e1rm::numeric, 1), 'volume', volume, 'km', km, 'seconds', seconds)), '[]'::jsonb),
        'run_km', coalesce(sum(km) filter (where is_run), 0),
        'run_seconds', coalesce(sum(seconds) filter (where is_run), 0),
        'weighted', coalesce(bool_or(coalesce(top_weight, 0) > 0 and not is_run), false))
    from ex;
$$;

create or replace function public.plan_workout_profile(p_workout_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
    select public.plan_workouts_profile(array[p_workout_id]);
$$;

-- Gives mixed sessions their missing half: a workout of the same day that no session has yet.
create or replace function public.plan_add_second_workouts(p_user_id uuid, p_timezone text)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_used uuid[] := '{}';
    v_added jsonb := '[]'::jsonb;
    v_status text;
    r record;
begin
    for r in
        select cs.id as session_id, cs.session_date, cs.title as session_title,
               first.id as first_id, other.id as other_id, other.title as other_title, day.d,
               greatest(coalesce(first.end_time, first.start_time), coalesce(other.end_time, other.start_time)) as done_at,
               one.has_run as first_is_run, both_done.sc
        from public.calendar_sessions cs
        join public.calendar_programs p on p.id = cs.program_id and not p.is_archived
        join public.workouts first on first.id = cs.workout_id
        cross join lateral (select (first.start_time at time zone p_timezone)::date as d) as day
        join public.workouts other on other.user_id = cs.user_id and other.id <> first.id
            and other.start_time >= (day.d::timestamp at time zone p_timezone)
            and other.start_time < ((day.d + 1)::timestamp at time zone p_timezone)
        cross join lateral (
            select (prof ->> 'run_km')::numeric > 0 or (prof ->> 'run_seconds')::numeric > 0 as has_run,
                   public.plan_score_session(cs.mode, cs.details, prof) as sc
            from (select public.plan_workout_profile(first.id) as prof offset 0) as x
        ) as one
        cross join lateral (
            select prof, (prof ->> 'run_km')::numeric > 0 or (prof ->> 'run_seconds')::numeric > 0 as has_run,
                   public.plan_score_session(cs.mode, cs.details, prof) as sc
            from (select public.plan_workout_profile(other.id) as prof offset 0) as x
        ) as two
        cross join lateral (
            select public.plan_score_session(cs.mode, cs.details, public.plan_workouts_profile(array[first.id, other.id])) as sc
        ) as both_done
        where cs.user_id = p_user_id and cs.link_source = 'auto' and cs.second_workout_id is null
          and cs.status in ('completed', 'partial', 'swapped')
          and public.plan_steps_total(cs.details) is not null
          and not exists (select 1 from public.calendar_sessions l where other.id in (l.workout_id, l.second_workout_id))
          -- One is the run and the other holds planned exercises, and together they do more of the session.
          and ((one.has_run and jsonb_path_exists(two.sc, '$.actual.exercises[*] ? (@.performed != null)'))
            or (two.has_run and jsonb_path_exists(one.sc, '$.actual.exercises[*] ? (@.performed != null)')))
          and (both_done.sc ->> 'adherence')::numeric > (one.sc ->> 'adherence')::numeric
          -- Another session planned that day may be what it was really for.
          and not exists (
              select 1 from public.calendar_sessions s2
              join public.calendar_programs p2 on p2.id = s2.program_id and not p2.is_archived
              where s2.user_id = p_user_id and s2.session_date = day.d
                and s2.status = 'planned' and s2.workout_id is null and s2.link_source is null
                and (public.plan_score_session(s2.mode, s2.details, two.prof) ->> 'score')::numeric >= 0.4)
        order by (both_done.sc ->> 'adherence')::numeric desc, abs(extract(epoch from other.start_time - first.start_time)), other.id
    loop
        continue when r.other_id = any(v_used) or r.session_id = any(v_used);
        v_status := case when (r.sc ->> 'adherence')::numeric >= 0.8 then 'completed' else 'partial' end;
        update public.calendar_sessions
        set workout_id = case when r.first_is_run then r.first_id else r.other_id end,
            second_workout_id = case when r.first_is_run then r.other_id else r.first_id end,
            match_score = (r.sc ->> 'score')::numeric + case when r.session_date = r.d then 0.2 else 0 end,
            actual = r.sc -> 'actual',
            adherence = (r.sc ->> 'adherence')::numeric,
            status = v_status,
            completed_at = r.done_at,
            updated_at = now()
        where id = r.session_id;
        v_used := v_used || r.other_id || r.session_id;
        v_added := v_added || jsonb_build_array(jsonb_build_object(
            'session_id', r.session_id, 'session_date', r.session_date, 'session_title', r.session_title,
            'workout_title', r.other_title, 'workout_date', r.d, 'second_workout', true,
            'adherence', (r.sc ->> 'adherence')::numeric, 'status', v_status));
    end loop;
    return v_added;
end;
$$;

create or replace function public.plan_link_workout(p_session_id uuid, p_workout_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_session public.calendar_sessions%rowtype;
    v_workout public.workouts%rowtype;
    v_sc jsonb;
    v_status text;
    v_other uuid;
begin
    select * into v_session from public.calendar_sessions
    where id = p_session_id and (auth.uid() is null or user_id = auth.uid());
    if not found then
        raise exception 'session not found' using errcode = '42501';
    end if;

    if p_workout_id is null then
        update public.calendar_sessions
        set workout_id = null, second_workout_id = null, match_score = null, actual = null, adherence = null,
            status = 'planned', completed_at = null, link_source = 'manual', updated_at = now()
        where id = p_session_id;
        return jsonb_build_object('session_id', p_session_id, 'status', 'planned', 'workout_id', null);
    end if;

    select * into v_workout from public.workouts where id = p_workout_id and user_id = v_session.user_id;
    if not found then
        raise exception 'workout not found' using errcode = '42501';
    end if;

    update public.calendar_sessions
    set workout_id = null, second_workout_id = null, match_score = null, actual = null, adherence = null,
        status = 'planned', completed_at = null, link_source = null, updated_at = now()
    where workout_id = p_workout_id and id <> p_session_id;

    -- It may also be the second workout of another session, which then has to do without it.
    for v_other in
        update public.calendar_sessions set second_workout_id = null
        where second_workout_id = p_workout_id and id <> p_session_id and user_id = v_session.user_id
        returning id
    loop
        perform public.plan_rematch_session(v_other);
    end loop;

    v_sc := public.plan_score_session(v_session.mode, v_session.details, public.plan_workout_profile(p_workout_id));
    v_status := case when (v_sc ->> 'adherence')::numeric >= 0.8 then 'completed' else 'partial' end;

    update public.calendar_sessions
    set workout_id = p_workout_id,
        second_workout_id = null,
        match_score = (v_sc ->> 'score')::numeric,
        actual = v_sc -> 'actual',
        adherence = (v_sc ->> 'adherence')::numeric,
        status = v_status,
        completed_at = coalesce(v_workout.end_time, v_workout.start_time),
        link_source = 'manual',
        updated_at = now()
    where id = p_session_id;

    return jsonb_build_object('session_id', p_session_id, 'status', v_status, 'workout_id', p_workout_id,
                              'adherence', (v_sc ->> 'adherence')::numeric, 'actual', v_sc -> 'actual');
end;
$$;

do $patch$
declare
    v_def text;
    v_edit text[];
begin
    -- The other exercises on their own are half of a mixed session, so they are matched to it before the run arrives.
    v_def := pg_get_functiondef('public.plan_score_session(text, jsonb, jsonb)'::regprocedure);
    foreach v_edit slice 1 in array array[
        [$o$            v_adherence := v_score;
        end if;
$o$, $n$            v_adherence := v_score;
        elsif v_steps is not null and v_other_sets > 0 then
            v_score := v_cov / v_n / 2;
        end if;
$n$]] loop
        if (length(v_def) - length(replace(v_def, v_edit[1], ''))) <> length(v_edit[1]) then
            raise exception 'plan_score_session does not have the expected shape';
        end if;
        v_def := replace(v_def, v_edit[1], v_edit[2]);
    end loop;
    execute v_def;

    -- plan_rematch_session and plan_process_workouts score both workouts, and leave a second one out of other matches.
    v_def := pg_get_functiondef('public.plan_rematch_session(uuid, text)'::regprocedure);
    if strpos(v_def, 'public.plan_workout_profile(v_session.workout_id)') = 0 then
        raise exception 'plan_rematch_session does not have the expected shape';
    end if;
    execute replace(v_def, 'public.plan_workout_profile(v_session.workout_id)',
                    'public.plan_workouts_profile(array[v_session.workout_id, v_session.second_workout_id])');

    v_def := pg_get_functiondef('public.plan_process_workouts(uuid, text)'::regprocedure);
    foreach v_edit slice 1 in array array[
        ['public.plan_workout_profile(cs.workout_id)', 'public.plan_workouts_profile(array[cs.workout_id, cs.second_workout_id])'],
        ['l.workout_id = wk.id', 'wk.id in (l.workout_id, l.second_workout_id)'],
        ['l.workout_id = w2.id', 'w2.id in (l.workout_id, l.second_workout_id)'],
        -- Before the matching, so the second half isn't taken for a session of the day before or after.
        [$o$    select count(*) into v_refreshed from upd;
$o$, $n$    select count(*) into v_refreshed from upd;

    v_matched := public.plan_add_second_workouts(p_user_id, v_tz);
$n$],
        -- And again after it, for when both workouts are new.
        [$o$    -- A workout on a planned day that fits no session$o$, $n$    v_matched := v_matched || public.plan_add_second_workouts(p_user_id, v_tz);

    -- A workout on a planned day that fits no session$n$]] loop
        if strpos(v_def, v_edit[1]) = 0 then
            raise exception 'plan_process_workouts does not have the expected shape: %', v_edit[1];
        end if;
        v_def := replace(v_def, v_edit[1], v_edit[2]);
    end loop;
    execute v_def;
end
$patch$;

revoke execute on function public.plan_workouts_profile(uuid[]) from public, anon;
revoke execute on function public.plan_add_second_workouts(uuid, text) from public, anon;
grant execute on function public.plan_workouts_profile(uuid[]) to authenticated, service_role;
grant execute on function public.plan_add_second_workouts(uuid, text) to authenticated, service_role;
