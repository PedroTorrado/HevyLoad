create or replace function public.plan_name_key(p_name text)
returns text
language sql
immutable
set search_path = ''
as $$
    select btrim(regexp_replace(lower(split_part(coalesce(p_name, ''), ':', 1)), '[^[:alnum:]]+', ' ', 'g'));
$$;

drop index if exists public.calendar_session_adjustments_once_key;
create unique index calendar_session_adjustments_once_key
    on public.calendar_session_adjustments (session_id, rule_id, exercise_key, triggered_by_workout_id, (coalesce(before ->> 'index', '')))
    where triggered_by_workout_id is not null;

create or replace function public.plan_apply_rules(p_user_id uuid, p_timezone text default 'UTC')
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_tz text := coalesce(nullif(btrim(p_timezone), ''), 'UTC');
    v_today date;
    v_created jsonb := '[]'::jsonb;
    ts record;
    x jsonb;
    t record;
    v_wdate date;
    v_prof jsonb;
    v_key text;
    v_planned jsonb;
    v_load numeric;
    v_hi numeric;
    v_delta numeric;
    v_r1 numeric;
    v_cur numeric;
    v_pct numeric;
    v_step numeric;
    v_raw numeric;
    v_miss boolean;
    v_short integer;
    v_working integer;
    v_max_rpe numeric;
    v_prev_w uuid;
    v_prev_miss boolean;
    v_near boolean;
    v_rule text;
    v_reason text;
    v_status text;
    v_before jsonb;
    v_after jsonb;
    v_id uuid;
    v_kind text;
    v_range jsonb;
    v_pace numeric;
    v_run_km numeric;
    v_shift integer;
    v_missed integer;
    v_week text;
    v_target uuid;
begin
    if p_user_id is null then
        raise exception 'p_user_id is required';
    end if;
    if auth.uid() is not null and auth.uid() <> p_user_id then
        raise exception 'not allowed to adjust another user''s plan' using errcode = '42501';
    end if;
    begin
        perform now() at time zone v_tz;
    exception when others then
        v_tz := 'UTC';
    end;
    v_today := (now() at time zone v_tz)::date;

    for ts in
        select cs.id, cs.program_id, cs.mode, cs.title, cs.details, cs.workout_id, w.start_time, w.title as workout_title
        from public.calendar_sessions cs
        join public.calendar_programs p on p.id = cs.program_id and not p.is_archived
        join public.workouts w on w.id = cs.workout_id
        where cs.user_id = p_user_id
          and cs.workout_id is not null
          and cs.rules_workout_id is distinct from cs.workout_id
          and cs.status in ('completed', 'partial')
          and w.start_time >= now() - interval '14 days'
        order by w.start_time
    loop
        v_wdate := (ts.start_time at time zone v_tz)::date;
        v_prof := public.plan_workout_profile(ts.workout_id);

        for x in select e from jsonb_array_elements(v_prof -> 'exercises') e
                 where not (e ->> 'is_run')::boolean and coalesce((e ->> 'top_weight')::numeric, 0) > 0 loop
            v_key := x ->> 'key';

            v_target := null;
            select cs.id into v_target
            from public.calendar_sessions cs
            cross join lateral jsonb_array_elements(coalesce(cs.details -> 'exercises', '[]'::jsonb)) e(ex)
            where cs.program_id = ts.program_id
              and cs.status = 'planned' and cs.workout_id is null
              and cs.session_date between greatest(v_wdate + 1, v_today) and v_wdate + 14
              and public.plan_name_key(ex ->> 'name') = v_key
            order by cs.session_date
            limit 1;
            continue when v_target is null;

          for t in
            select cs.id, cs.session_date, cs.protected, cs.title, (i - 1)::int as idx, ex
            from public.calendar_sessions cs
            cross join lateral jsonb_array_elements(cs.details -> 'exercises') with ordinality e(ex, i)
            where cs.id = v_target and public.plan_name_key(ex ->> 'name') = v_key
            order by i
          loop
            continue when t.protected;
            continue when coalesce(jsonb_typeof(t.ex -> 'load_kg'), '') <> 'number';
            continue when exists (select 1 from public.calendar_session_adjustments a
                                  where a.session_id = t.id and a.exercise_key = v_key and a.triggered_by_workout_id = ts.workout_id
                                    and a.before ->> 'index' = t.idx::text);

            v_load := (t.ex ->> 'load_kg')::numeric;
            v_hi := (t.ex ->> 'load_kg_max')::numeric;
            v_near := exists (select 1 from public.calendar_sessions p2
                              where p2.program_id = ts.program_id and p2.protected
                                and p2.session_date between t.session_date + 1 and t.session_date + 3);

            v_miss := false;
            v_short := 0;
            v_working := 0;
            select e into v_planned
            from jsonb_array_elements(coalesce(ts.details -> 'exercises', '[]'::jsonb)) e
            where public.plan_name_key(e ->> 'name') = v_key
            limit 1;
            if v_planned is not null then
                select count(*) filter (where (v_planned ->> 'reps_min') is not null and st.reps < (v_planned ->> 'reps_min')::int),
                       count(*),
                       max(st.rpe)
                into v_short, v_working, v_max_rpe
                from public.sets st join public.exercises e on e.id = st.exercise_id
                where st.workout_id = ts.workout_id and coalesce(st.set_type, 'normal') <> 'warmup'
                  and public.plan_name_key(e.name) = v_key;
                v_miss := coalesce(v_working > 0 and (
                    v_short * 2 >= v_working
                    or coalesce(jsonb_typeof(v_planned -> 'rpe') = 'number' and v_max_rpe >= (v_planned ->> 'rpe')::numeric + 1, false)), false);
            end if;

            v_prev_miss := false;
            if v_miss then
                select w.id into v_prev_w
                from public.workouts w
                where w.user_id = p_user_id and w.start_time < ts.start_time
                  and exists (select 1 from public.sets st join public.exercises e on e.id = st.exercise_id
                              where st.workout_id = w.id and public.plan_name_key(e.name) = v_key)
                order by w.start_time desc limit 1;
                v_prev_miss := v_prev_w is not null and exists (
                    select 1 from public.calendar_session_adjustments a
                    where a.triggered_by_workout_id = v_prev_w and a.exercise_key = v_key
                      and a.rule_id = 'R2' and a.status <> 'reverted' and coalesce((a.evidence ->> 'missed')::boolean, false));
            end if;

            v_r1 := null;
            v_cur := public.plan_best_e1rm(p_user_id, v_key, ts.start_time - interval '42 days', ts.start_time + interval '1 second');
            v_pct := (t.ex ->> 'intensity_pct')::numeric;
            if v_cur > 0 and v_pct > 0 then
                v_raw := public.plan_round_25(v_cur * v_pct) - v_load;
                v_step := floor(v_load * 0.05 / 2.5) * 2.5;
                v_r1 := sign(v_raw) * least(floor(abs(v_raw) / 2.5) * 2.5, v_step);
                if abs(v_r1) < 2.5 then v_r1 := null; end if;
            end if;

            if v_miss and v_prev_miss then
                v_rule := 'R2';
                v_delta := -greatest(2.5, public.plan_round_25(v_load * 0.05));
                v_reason := format('Missed reps on %s twice in a row: drop to %s kg', x ->> 'name', public.plan_num_text(v_load + v_delta));
            elsif v_miss and v_r1 < 0 then
                v_rule := 'R1';
                v_delta := v_r1;
                v_reason := format('%s e1RM %s kg and reps missed: %s → %s kg', x ->> 'name', public.plan_num_text(v_cur), public.plan_num_text(v_load), public.plan_num_text(v_load + v_delta));
            elsif v_miss then
                v_rule := 'R2';
                v_delta := 0;
                v_reason := format('Missed reps on %s (%s of %s sets short): hold %s kg', x ->> 'name', v_short, v_working, public.plan_num_text(v_load));
            elsif v_r1 is not null then
                v_rule := 'R1';
                v_delta := v_r1;
                v_reason := format('%s e1RM now %s kg (plan assumed %s kg): %s → %s kg', x ->> 'name', public.plan_num_text(v_cur),
                                   public.plan_num_text(round(v_load / v_pct, 1)), public.plan_num_text(v_load), public.plan_num_text(v_load + v_delta));
            else
                continue;
            end if;

            v_status := case when v_delta = 0 then 'applied'
                             when v_near then 'proposed'
                             when abs(v_delta) / v_load <= 0.0501 then 'applied'
                             else 'proposed' end;
            if v_near and v_delta <> 0 then
                v_reason := v_reason || ' (proposed: within 3 days of a test, race or deload)';
            end if;
            v_before := jsonb_build_object('kind', 'load', 'index', t.idx, 'name', t.ex ->> 'name', 'load', t.ex ->> 'load', 'load_kg', v_load, 'load_kg_max', v_hi);
            v_after := jsonb_build_object('kind', 'load', 'index', t.idx, 'name', t.ex ->> 'name',
                                          'load', public.plan_set_load_text(t.ex ->> 'load', v_load + v_delta, v_hi + v_delta),
                                          'load_kg', v_load + v_delta, 'load_kg_max', v_hi + v_delta);

            v_id := null;
            insert into public.calendar_session_adjustments
                (user_id, program_id, session_id, source, rule_id, exercise_key, before, after, reason, evidence, status, triggered_by_workout_id)
            values (p_user_id, ts.program_id, t.id, 'rule', v_rule, v_key, v_before, v_after, v_reason,
                    jsonb_build_object('workout', ts.workout_title, 'workout_date', v_wdate, 'e1rm', v_cur, 'intensity_pct', v_pct,
                                       'missed', v_miss, 'short_sets', v_short, 'working_sets', v_working, 'max_rpe', v_max_rpe,
                                       'second_miss', v_miss and v_prev_miss),
                    v_status, ts.workout_id)
            on conflict do nothing
            returning id into v_id;

            if v_id is not null then
                if v_status = 'applied' and v_delta <> 0 then
                    perform public.plan_write_change(t.id, v_after);
                end if;
                v_created := v_created || jsonb_build_array(jsonb_build_object(
                    'id', v_id, 'rule', v_rule, 'status', v_status, 'session', t.title, 'date', t.session_date, 'reason', v_reason));
            end if;
          end loop;
        end loop;

        v_run_km := coalesce((v_prof ->> 'run_km')::numeric, 0);
        v_kind := public.plan_run_kind(ts.title, ts.details ->> 'pace');
        v_range := public.plan_pace_range(ts.details ->> 'pace');
        if ts.mode = 'running' and v_run_km > 0 and v_kind is not null and v_range is not null then
            if (coalesce(ts.title, '') || ' ' || coalesce(ts.details ->> 'pace', '')) ~* 'interval|\mreps\M|\d+\s*x\s*\d' then
                with r as (
                    select st.distance_km as km, st.duration_s as s, st.duration_s / st.distance_km as pace
                    from public.sets st join public.exercises e on e.id = st.exercise_id
                    where st.workout_id = ts.workout_id and st.distance_km > 0 and st.duration_s > 0
                      and e.name ~* '(^|[^a-z])(run|running|jog|jogging|treadmill|corrida)([^a-z]|$)'
                ), m as (select percentile_cont(0.5) within group (order by pace) as med, count(*) as n from r)
                select case when m.n >= 2 then sum(r.s) / nullif(sum(r.km), 0) end into v_pace
                from r, m where r.pace <= m.med group by m.n;
            else
                v_pace := case when v_run_km > 0 then (v_prof ->> 'run_seconds')::numeric / v_run_km end;
            end if;

            v_shift := 0;
            if v_pace is not null and v_kind = 'quality' then
                if v_pace <= (v_range ->> 'fast')::numeric - 5
                   and (coalesce(jsonb_typeof(ts.details -> 'distance_km'), '') <> 'number' or v_run_km >= 0.95 * (ts.details ->> 'distance_km')::numeric) then
                    v_shift := -5;
                elsif v_pace >= (v_range ->> 'slow')::numeric + 10 then
                    v_shift := 5;
                end if;
            end if;

            if v_shift <> 0 or (v_kind = 'easy' and v_pace is not null and v_pace < (v_range ->> 'fast')::numeric - 15) then
                select cs.id, cs.session_date, cs.protected, cs.title, cs.details
                into t
                from public.calendar_sessions cs
                where cs.program_id = ts.program_id and cs.mode = 'running'
                  and cs.status = 'planned' and cs.workout_id is null and not cs.protected
                  and cs.session_date between greatest(v_wdate + 1, v_today) and v_wdate + 14
                  and public.plan_run_kind(cs.title, cs.details ->> 'pace') = v_kind
                  and public.plan_pace_range(cs.details ->> 'pace') is not null
                  and not (v_kind = 'easy' and coalesce(cs.details ->> 'notes', '') ilike '%keep easy runs easy%')
                order by cs.session_date
                limit 1;

                if found then
                    v_near := exists (select 1 from public.calendar_sessions p2
                                      where p2.program_id = ts.program_id and p2.protected
                                        and p2.session_date between t.session_date + 1 and t.session_date + 3);
                    if v_kind = 'quality' then
                        v_rule := 'R3';
                        v_before := jsonb_build_object('kind', 'pace', 'pace', t.details ->> 'pace');
                        v_after := jsonb_build_object('kind', 'pace', 'pace', public.plan_shift_pace_text(t.details ->> 'pace', v_shift));
                        v_reason := format('%s ran %s, %s s/km %s %s: target %s by 5 s/km',
                            ts.workout_title, public.plan_fmt_pace(v_pace),
                            abs(round(v_pace - case when v_shift < 0 then (v_range ->> 'fast')::numeric else (v_range ->> 'slow')::numeric end)),
                            case when v_shift < 0 then 'faster than' else 'slower than' end,
                            ts.details ->> 'pace', case when v_shift < 0 then 'tightened' else 'relaxed' end);
                        v_status := case when v_near then 'proposed' else 'applied' end;
                    else
                        v_rule := 'R3';
                        v_before := jsonb_build_object('kind', 'notes', 'notes', t.details ->> 'notes');
                        v_after := jsonb_build_object('kind', 'notes', 'notes', btrim(coalesce(t.details ->> 'notes', '') || ' Keep easy runs easy: the last one averaged '
                            || public.plan_fmt_pace(v_pace) || ', faster than the planned range.'));
                        v_reason := format('Easy run at %s, %s s/km faster than %s: keep easy runs easy', public.plan_fmt_pace(v_pace),
                            round((v_range ->> 'fast')::numeric - v_pace), ts.details ->> 'pace');
                        v_status := 'applied';
                    end if;
                    if v_near and v_status = 'proposed' then
                        v_reason := v_reason || ' (proposed: within 3 days of a test, race or deload)';
                    end if;

                    v_id := null;
                    insert into public.calendar_session_adjustments
                        (user_id, program_id, session_id, source, rule_id, exercise_key, before, after, reason, evidence, status, triggered_by_workout_id)
                    values (p_user_id, ts.program_id, t.id, 'rule', v_rule, 'run:' || v_kind, v_before, v_after, v_reason,
                            jsonb_build_object('workout', ts.workout_title, 'workout_date', v_wdate, 'pace_s_per_km', round(v_pace),
                                               'target', ts.details ->> 'pace', 'run_km', v_run_km),
                            v_status, ts.workout_id)
                    on conflict do nothing
                    returning id into v_id;
                    if v_id is not null then
                        if v_status = 'applied' then
                            perform public.plan_write_change(t.id, v_after);
                        end if;
                        v_created := v_created || jsonb_build_array(jsonb_build_object(
                            'id', v_id, 'rule', v_rule, 'status', v_status, 'session', t.title, 'date', t.session_date, 'reason', v_reason));
                    end if;
                end if;
            end if;
        end if;

        update public.calendar_sessions set rules_workout_id = ts.workout_id where id = ts.id;
    end loop;

    for t in
        select p.id as program_id, count(*) as missed
        from public.calendar_programs p
        join public.calendar_sessions cs on cs.program_id = p.id
        where p.user_id = p_user_id and not p.is_archived
          and ((cs.status = 'skipped' and cs.session_date between v_today - 7 and v_today - 1)
            or (cs.status = 'planned' and cs.session_date between v_today - 7 and v_today - 3))
        group by p.id
        having count(*) >= 2
    loop
        v_week := 'week:' || to_char(date_trunc('week', v_today)::date, 'YYYY-MM-DD');
        v_id := null;
        insert into public.calendar_session_adjustments
            (user_id, program_id, session_id, source, rule_id, exercise_key, reason, evidence, status)
        values (p_user_id, t.program_id, null, 'rule', 'R4', v_week,
                format('%s planned sessions missed in the last 7 days. Missed work is not added to later sessions; review the block.', t.missed),
                jsonb_build_object('missed', t.missed, 'from', v_today - 7, 'to', v_today - 1), 'proposed')
        on conflict do nothing
        returning id into v_id;
        if v_id is not null then
            v_created := v_created || jsonb_build_array(jsonb_build_object('id', v_id, 'rule', 'R4', 'status', 'proposed', 'reason', t.missed || ' sessions missed'));
        end if;
    end loop;

    return v_created;
end;
$$;

update public.calendar_sessions set details = details where jsonb_typeof(details -> 'exercises') = 'array';