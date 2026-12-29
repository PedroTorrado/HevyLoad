-- Different names for the same lift. Takes and gives a name as plan_name_key or plan_name_base writes it.
-- To add one, add a row: the other name, then the name to compare with. Only names that mean exactly the same
-- lift belong here: a push press or push jerk uses the legs, so neither is an overhead press.
create or replace function public.plan_exercise_alias(p_key text)
returns text
language sql
immutable
set search_path = ''
as $$
    select coalesce((
        select a.name || substr(p_key, length(a.alias) + 1)
        from (values
            ('strict press', 'overhead press')
        ) as a(alias, name)
        where p_key = a.alias or starts_with(p_key, a.alias || ' ')
        order by length(a.alias) desc
        limit 1), p_key);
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
    v_key text;
    v_base text;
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
        v_key := public.plan_exercise_alias(public.plan_name_key(v_ex ->> 'name'));
        v_base := public.plan_exercise_alias(public.plan_name_base(v_ex ->> 'name'));
        v_match := null;
        v_credit := null;

        -- The very same name first, then another name for the same lift, then the same lift with other equipment.
        select x, case when public.plan_exercise_alias(x ->> 'key') = v_key then 1 else 0.75 end
        into v_match, v_credit
        from jsonb_array_elements(coalesce(p_profile -> 'exercises', '[]'::jsonb)) as x
        where public.plan_exercise_alias(x ->> 'key') = v_key
           or (x ->> 'base' <> '' and public.plan_exercise_alias(x ->> 'base') = v_base)
        order by (x ->> 'key' = public.plan_name_key(v_ex ->> 'name')) desc,
                 (public.plan_exercise_alias(x ->> 'key') = v_key) desc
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

-- Compares a finished session with its workout again, after the matching itself was corrected.
-- Only the session's own result changes: not the workout, not which workout it is linked to, and no plan rule runs.
create or replace function public.plan_rematch_session(p_session_id uuid, p_timezone text default 'UTC')
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_tz text := coalesce(nullif(btrim(p_timezone), ''), 'UTC');
    v_session public.calendar_sessions%rowtype;
    v_start timestamptz;
    v_sc jsonb;
    v_total numeric;
    v_status text;
begin
    begin
        perform now() at time zone v_tz;
    exception when others then
        v_tz := 'UTC';
    end;

    select * into v_session from public.calendar_sessions
    where id = p_session_id and (auth.uid() is null or user_id = auth.uid())
    for update;
    if not found then
        raise exception 'session not found' using errcode = '42501';
    end if;
    if v_session.workout_id is null or v_session.status not in ('completed', 'partial', 'swapped') then
        raise exception 'only a finished session with a workout can be matched again' using errcode = '22023';
    end if;

    select start_time into v_start from public.workouts
    where id = v_session.workout_id and user_id = v_session.user_id;
    if not found then
        raise exception 'workout not found' using errcode = '42501';
    end if;

    v_sc := public.plan_score_session(v_session.mode, v_session.details, public.plan_workout_profile(v_session.workout_id));
    -- The same score plan_process_workouts gives: a link made by hand has no extra for the right day.
    v_total := (v_sc ->> 'score')::numeric
        + case when v_session.link_source = 'auto' and (v_sc ->> 'score')::numeric > 0
                    and v_session.session_date = (v_start at time zone v_tz)::date then 0.2 else 0 end;
    v_status := case
        when v_session.status = 'swapped' and v_total < 0.4 then 'swapped'
        when (v_sc ->> 'adherence')::numeric >= 0.8 then 'completed'
        else 'partial' end;

    update public.calendar_sessions
    set match_score = round(v_total, 3),
        actual = v_sc -> 'actual',
        adherence = (v_sc ->> 'adherence')::numeric,
        status = v_status,
        updated_at = now()
    where id = p_session_id;

    return jsonb_build_object('session_id', p_session_id, 'status_before', v_session.status, 'status', v_status,
                              'adherence_before', v_session.adherence, 'adherence', (v_sc ->> 'adherence')::numeric,
                              'actual', v_sc -> 'actual');
end;
$$;

revoke execute on function public.plan_exercise_alias(text) from public, anon;
revoke execute on function public.plan_rematch_session(uuid, text) from public, anon;
grant execute on function public.plan_exercise_alias(text) to authenticated, service_role;
grant execute on function public.plan_rematch_session(uuid, text) to authenticated, service_role;
