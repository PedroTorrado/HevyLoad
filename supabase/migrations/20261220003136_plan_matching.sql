alter table public.calendar_sessions
    add column if not exists workout_id uuid references public.workouts(id) on delete set null,
    add column if not exists match_score numeric,
    add column if not exists actual jsonb,
    add column if not exists adherence numeric,
    add column if not exists link_source text check (link_source in ('auto', 'manual'));

create index if not exists calendar_sessions_workout_idx on public.calendar_sessions (workout_id) where workout_id is not null;

alter table public.calendar_sessions drop constraint if exists calendar_sessions_status_check;
alter table public.calendar_sessions add constraint calendar_sessions_status_check
    check (status in ('planned', 'completed', 'partial', 'skipped'));

create or replace function public.plan_name_key(p_name text)
returns text
language sql
immutable
set search_path = ''
as $$
    select btrim(regexp_replace(lower(coalesce(p_name, '')), '[^[:alnum:]]+', ' ', 'g'));
$$;

create or replace function public.plan_name_base(p_name text)
returns text
language sql
immutable
set search_path = ''
as $$
    select public.plan_name_key(regexp_replace(coalesce(p_name, ''), '\s*\([^)]*\)', '', 'g'));
$$;

create or replace function public.plan_workout_profile(p_workout_id uuid)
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
        where st.workout_id = p_workout_id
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

create or replace function public.plan_score_session(p_mode text, p_details jsonb, p_profile jsonb)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
    v_planned jsonb := coalesce(p_details -> 'exercises', '[]'::jsonb);
    v_n integer;
    v_ex jsonb;
    v_match jsonb;
    v_credit numeric;
    v_sets numeric;
    v_cov numeric := 0;
    v_planned_sets numeric := 0;
    v_done_sets numeric := 0;
    v_rows jsonb := '[]'::jsonb;
    v_performed text[] := '{}';
    v_run_km numeric := coalesce((p_profile ->> 'run_km')::numeric, 0);
    v_run_s numeric := coalesce((p_profile ->> 'run_seconds')::numeric, 0);
    v_plan_km numeric := case when jsonb_typeof(p_details -> 'distance_km') = 'number' then (p_details ->> 'distance_km')::numeric end;
    v_plan_min numeric := case when jsonb_typeof(p_details -> 'duration_minutes') = 'number' then (p_details ->> 'duration_minutes')::numeric end;
    v_score numeric := 0;
    v_adherence numeric := 0;
    v_extra jsonb;
begin
    if jsonb_typeof(v_planned) <> 'array' then
        v_planned := '[]'::jsonb;
    end if;
    v_n := jsonb_array_length(v_planned);

    for v_ex in select value from jsonb_array_elements(v_planned) loop
        v_sets := case when jsonb_typeof(v_ex -> 'sets') = 'number' then greatest((v_ex ->> 'sets')::numeric, 1) else 1 end;
        v_planned_sets := v_planned_sets + v_sets;
        v_match := null;
        v_credit := null;

        select x, case when x ->> 'key' = public.plan_name_key(v_ex ->> 'name') then 1 else 0.75 end
        into v_match, v_credit
        from jsonb_array_elements(coalesce(p_profile -> 'exercises', '[]'::jsonb)) as x
        where x ->> 'key' = public.plan_name_key(v_ex ->> 'name')
           or (x ->> 'base' <> '' and x ->> 'base' = public.plan_name_base(v_ex ->> 'name'))
        order by (x ->> 'key' = public.plan_name_key(v_ex ->> 'name')) desc
        limit 1;

        if v_match is not null then
            v_cov := v_cov + v_credit;
            v_done_sets := v_done_sets + least(greatest(coalesce((v_match ->> 'working_sets')::numeric, 0), 0), v_sets);
            v_performed := v_performed || (v_match ->> 'name');
        end if;

        v_rows := v_rows || jsonb_build_array(jsonb_build_object(
            'planned', v_ex ->> 'name',
            'planned_sets', v_sets,
            'performed', v_match ->> 'name',
            'working_sets', coalesce((v_match ->> 'working_sets')::integer, 0),
            'top_weight', v_match -> 'top_weight',
            'e1rm', v_match -> 'e1rm'));
    end loop;

    if p_mode = 'running' then
        if v_run_km > 0 or v_run_s > 0 then
            v_score := case
                when v_plan_km > 0 then least(v_run_km / v_plan_km, 1)
                when v_plan_min > 0 then least(v_run_s / 60 / v_plan_min, 1)
                else 0.6 end;
            v_adherence := v_score;
        end if;
    elsif v_n > 0 then
        v_score := v_cov / v_n;
        v_adherence := case when v_planned_sets > 0 then v_done_sets / v_planned_sets else 0 end;
    elsif p_mode = 'other' or coalesce((p_profile ->> 'weighted')::boolean, false) then
        v_score := 0.5;
        v_adherence := 1;
    end if;

    select coalesce(jsonb_agg(x ->> 'name'), '[]'::jsonb) into v_extra
    from jsonb_array_elements(coalesce(p_profile -> 'exercises', '[]'::jsonb)) as x
    where not ((x ->> 'name') = any(v_performed));

    return jsonb_build_object(
        'score', round(v_score, 3),
        'adherence', round(least(v_adherence, 1), 3),
        'actual', jsonb_build_object(
            'exercises', v_rows,
            'extra_exercises', v_extra,
            'run_km', round(v_run_km, 2),
            'run_minutes', round(v_run_s / 60, 1),
            'pace_s_per_km', case when v_run_km > 0 and v_run_s > 0 then round(v_run_s / v_run_km) end));
end;
$$;

create or replace function public.plan_process_workouts(p_user_id uuid, p_timezone text default 'UTC')
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_tz text := coalesce(nullif(btrim(p_timezone), ''), 'UTC');
    v_from date;
    v_to date;
    v_used_w uuid[] := '{}';
    v_used_s uuid[] := '{}';
    v_matched jsonb := '[]'::jsonb;
    v_refreshed integer := 0;
    v_unmatched jsonb;
    v_status text;
    r record;
begin
    if p_user_id is null then
        raise exception 'p_user_id is required';
    end if;
    if auth.uid() is not null and auth.uid() <> p_user_id then
        raise exception 'not allowed to process another user''s plan' using errcode = '42501';
    end if;
    begin
        perform now() at time zone v_tz;
    exception when others then
        v_tz := 'UTC';
    end;

    select min(p.start_date) - 1, max(p.start_date + p.duration_weeks * 7) + 1
    into v_from, v_to
    from public.calendar_programs p
    where p.user_id = p_user_id and not p.is_archived;

    if v_from is null then
        return jsonb_build_object('matched', '[]'::jsonb, 'refreshed', 0, 'unmatched_workouts', '[]'::jsonb);
    end if;

    with x as (
        select cs.id,
               public.plan_score_session(cs.mode, cs.details, public.plan_workout_profile(cs.workout_id)) as sc
        from public.calendar_sessions cs
        where cs.user_id = p_user_id and cs.link_source = 'auto' and cs.workout_id is not null
          and cs.session_date between v_from and v_to
    ), upd as (
        update public.calendar_sessions cs
        set actual = x.sc -> 'actual',
            adherence = (x.sc ->> 'adherence')::numeric,
            status = case when (x.sc ->> 'adherence')::numeric >= 0.8 then 'completed' else 'partial' end,
            updated_at = now()
        from x
        where cs.id = x.id
          and (cs.actual is distinct from x.sc -> 'actual' or cs.adherence is distinct from (x.sc ->> 'adherence')::numeric)
        returning 1
    )
    select count(*) into v_refreshed from upd;

    for r in
        with s as (
            select cs.id, cs.session_date, cs.mode, cs.details, cs.title
            from public.calendar_sessions cs
            join public.calendar_programs p on p.id = cs.program_id and not p.is_archived
            where cs.user_id = p_user_id
              and cs.status = 'planned' and cs.workout_id is null and cs.link_source is null
              and cs.session_date between v_from and v_to
        ), w as materialized (
            select wk.id, wk.title, wk.start_time, wk.end_time,
                   (wk.start_time at time zone v_tz)::date as d,
                   public.plan_workout_profile(wk.id) as prof
            from public.workouts wk
            where wk.user_id = p_user_id
              and wk.start_time >= ((v_from - 1)::timestamp at time zone v_tz)
              and wk.start_time < ((v_to + 2)::timestamp at time zone v_tz)
              and not exists (select 1 from public.calendar_sessions l where l.workout_id = wk.id)
              and exists (
                  select 1 from s
                  where s.session_date between (wk.start_time at time zone v_tz)::date - 1
                                           and (wk.start_time at time zone v_tz)::date + 1)
        )
        select s.id as session_id, s.session_date, s.title as session_title,
               w.id as workout_id, w.title as workout_title, w.start_time, w.end_time, w.d,
               sc,
               (sc ->> 'score')::numeric
                   + case when s.session_date = w.d and (sc ->> 'score')::numeric > 0 then 0.2 else 0 end as total
        from s
        join w on s.session_date between w.d - 1 and w.d + 1
        cross join lateral public.plan_score_session(s.mode, s.details, w.prof) as sc
        order by total desc, abs(s.session_date - w.d), w.start_time
    loop
        exit when r.total < 0.4;
        continue when r.workout_id = any(v_used_w) or r.session_id = any(v_used_s);

        v_status := case when (r.sc ->> 'adherence')::numeric >= 0.8 then 'completed' else 'partial' end;
        update public.calendar_sessions
        set workout_id = r.workout_id,
            match_score = round(r.total, 3),
            actual = r.sc -> 'actual',
            adherence = (r.sc ->> 'adherence')::numeric,
            status = v_status,
            completed_at = coalesce(r.end_time, r.start_time),
            link_source = 'auto',
            updated_at = now()
        where id = r.session_id;

        v_used_w := v_used_w || r.workout_id;
        v_used_s := v_used_s || r.session_id;
        v_matched := v_matched || jsonb_build_array(jsonb_build_object(
            'session_id', r.session_id, 'session_date', r.session_date, 'session_title', r.session_title,
            'workout_title', r.workout_title, 'workout_date', r.d,
            'score', round(r.total, 3), 'adherence', (r.sc ->> 'adherence')::numeric, 'status', v_status));
    end loop;

    select coalesce(jsonb_agg(jsonb_build_object('workout_id', u.id, 'title', u.title, 'date', u.d) order by u.d desc), '[]'::jsonb)
    into v_unmatched
    from (
        select wk.id, wk.title, (wk.start_time at time zone v_tz)::date as d
        from public.workouts wk
        where wk.user_id = p_user_id
          and wk.start_time >= ((v_from + 1)::timestamp at time zone v_tz)
          and wk.start_time < ((v_to + 1)::timestamp at time zone v_tz)
          and not exists (select 1 from public.calendar_sessions l where l.workout_id = wk.id)
        order by wk.start_time desc
        limit 20
    ) u;

    return jsonb_build_object('matched', v_matched, 'refreshed', v_refreshed, 'unmatched_workouts', v_unmatched);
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
begin
    select * into v_session from public.calendar_sessions
    where id = p_session_id and (auth.uid() is null or user_id = auth.uid());
    if not found then
        raise exception 'session not found' using errcode = '42501';
    end if;

    if p_workout_id is null then
        update public.calendar_sessions
        set workout_id = null, match_score = null, actual = null, adherence = null,
            status = 'planned', completed_at = null, link_source = 'manual', updated_at = now()
        where id = p_session_id;
        return jsonb_build_object('session_id', p_session_id, 'status', 'planned', 'workout_id', null);
    end if;

    select * into v_workout from public.workouts where id = p_workout_id and user_id = v_session.user_id;
    if not found then
        raise exception 'workout not found' using errcode = '42501';
    end if;

    update public.calendar_sessions
    set workout_id = null, match_score = null, actual = null, adherence = null,
        status = 'planned', completed_at = null, link_source = null, updated_at = now()
    where workout_id = p_workout_id and id <> p_session_id;

    v_sc := public.plan_score_session(v_session.mode, v_session.details, public.plan_workout_profile(p_workout_id));
    v_status := case when (v_sc ->> 'adherence')::numeric >= 0.8 then 'completed' else 'partial' end;

    update public.calendar_sessions
    set workout_id = p_workout_id,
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

revoke execute on function public.plan_name_key(text) from public, anon;
revoke execute on function public.plan_name_base(text) from public, anon;
revoke execute on function public.plan_workout_profile(uuid) from public, anon;
revoke execute on function public.plan_score_session(text, jsonb, jsonb) from public, anon;
revoke execute on function public.plan_process_workouts(uuid, text) from public, anon;
revoke execute on function public.plan_link_workout(uuid, uuid) from public, anon;
grant execute on function public.plan_name_key(text) to authenticated;
grant execute on function public.plan_name_base(text) to authenticated;
grant execute on function public.plan_workout_profile(uuid) to authenticated;
grant execute on function public.plan_score_session(text, jsonb, jsonb) to authenticated;
grant execute on function public.plan_process_workouts(uuid, text) to authenticated;
grant execute on function public.plan_link_workout(uuid, uuid) to authenticated;