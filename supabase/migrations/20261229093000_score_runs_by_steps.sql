-- A run with structured steps is scored against those steps. details.duration_minutes also holds the warm-up and
-- cool-down around them, which are often not recorded, so a run done in full looked unfinished.

-- What the steps add up to, as {"seconds", "metres"}. Null when there are none, or when they are out of date:
-- the same rule as areStepsOutdated in cloudflare/run-steps.mjs.
create or replace function public.plan_steps_total(p_details jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
    with step as (
        select s, 1 as times
        from jsonb_array_elements(case when jsonb_typeof(p_details -> 'run_steps') = 'array' then p_details -> 'run_steps' else '[]'::jsonb end) as s
        where s ->> 'type' <> 'repeat'
        union all
        select i, (s ->> 'count')::integer
        from jsonb_array_elements(case when jsonb_typeof(p_details -> 'run_steps') = 'array' then p_details -> 'run_steps' else '[]'::jsonb end) as s
        cross join lateral jsonb_array_elements(case when s ->> 'type' = 'repeat' then s -> 'steps' else '[]'::jsonb end) as i
    ), total as (
        select coalesce(sum((s ->> 'duration_s')::numeric * times), 0) as seconds,
               coalesce(sum((s ->> 'distance_m')::numeric * times), 0) as metres
        from step
    )
    select jsonb_build_object('seconds', seconds, 'metres', metres)
    from total
    where seconds + metres > 0
      and not (coalesce(jsonb_typeof(p_details -> 'run_steps_for'), 'null') <> 'null' and exists (
          select 1 from unnest(array['pace', 'distance_km', 'duration_minutes']) as k
          where nullif(p_details -> 'run_steps_for' -> k, 'null'::jsonb) is distinct from nullif(p_details -> k, 'null'::jsonb)));
$$;

-- How much of the steps a run covers, from 0 to 1. Steps in both time and distance are compared at the pace that was run.
-- Null when the run lacks the time or distance needed to tell.
create or replace function public.plan_steps_done(p_total jsonb, p_km numeric, p_seconds numeric)
returns numeric
language sql
immutable
set search_path = ''
as $$
    select case
        when coalesce(p_km, 0) <= 0 and coalesce(p_seconds, 0) <= 0 then 0
        when t.metres = 0 then case when p_seconds > 0 then least(p_seconds / t.seconds, 1) end
        when t.seconds = 0 then case when p_km > 0 then least(p_km * 1000 / t.metres, 1) end
        when p_km > 0 and p_seconds > 0 then least(p_seconds / (t.seconds + t.metres / 1000 * p_seconds / p_km), 1)
    end
    from (select (p_total ->> 'seconds')::numeric as seconds, (p_total ->> 'metres')::numeric as metres) as t;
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
    v_steps jsonb := public.plan_steps_total(p_details);
    v_run_part numeric;
    v_other_sets numeric := 0;
    v_other_done numeric := 0;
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
        -- With steps, the run itself is scored by them, so a planned "Run" is not counted a second time.
        if public.plan_name_base(v_ex ->> 'name') not in ('run', 'running', 'treadmill') then
            v_other_sets := v_other_sets + v_sets;
            v_other_done := v_other_done + least(greatest(coalesce((v_match ->> 'working_sets')::numeric, 0), 0), v_sets);
        end if;

        v_rows := v_rows || jsonb_build_array(jsonb_build_object(
            'planned', v_ex ->> 'name',
            'planned_sets', v_sets,
            'performed', v_match ->> 'name',
            'working_sets', coalesce((v_match ->> 'working_sets')::integer, 0),
            'top_weight', v_match -> 'top_weight',
            'e1rm', v_match -> 'e1rm'));
    end loop;

    if v_steps is not null then
        v_run_part := public.plan_steps_done(v_steps, v_run_km, v_run_s);
    end if;

    if p_mode = 'running' then
        if v_run_km > 0 or v_run_s > 0 then
            v_score := case
                when v_run_part is not null then v_run_part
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

    -- A run with steps and other exercises: the run is half of the session, the exercises together the other half.
    if v_run_part is not null and v_other_sets > 0 then
        v_adherence := (v_run_part + v_other_done / v_other_sets) / 2;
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

revoke execute on function public.plan_steps_total(jsonb) from public, anon;
revoke execute on function public.plan_steps_done(jsonb, numeric, numeric) from public, anon;
grant execute on function public.plan_steps_total(jsonb) to authenticated, service_role;
grant execute on function public.plan_steps_done(jsonb, numeric, numeric) to authenticated, service_role;
