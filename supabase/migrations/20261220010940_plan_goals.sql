alter table public.calendar_sessions drop constraint if exists calendar_sessions_status_check;
alter table public.calendar_sessions add constraint calendar_sessions_status_check
    check (status in ('planned', 'completed', 'partial', 'swapped', 'skipped'));

alter table public.calendar_programs
    add column if not exists event_name text,
    add column if not exists event_date date;

create table if not exists public.calendar_program_targets (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    program_id uuid not null references public.calendar_programs(id) on delete cascade,
    kind text not null check (kind in ('lift_rm', 'run_time', 'custom')),
    label text not null,
    exercise_name text,
    reps integer check (reps between 1 and 20),
    distance_km numeric check (distance_km > 0),
    target_value numeric not null,
    unit text not null check (unit in ('kg', 's', 'other')),
    direction text not null check (direction in ('increase', 'decrease')),
    baseline_value numeric,
    baseline_date date,
    target_date date not null,
    session_id uuid references public.calendar_sessions(id) on delete set null,
    source text not null default 'plan' check (source in ('plan', 'user', 'review')),
    notes text,
    created_at timestamptz not null default now()
);
create index if not exists calendar_program_targets_program_idx on public.calendar_program_targets (program_id);
create index if not exists calendar_program_targets_user_idx on public.calendar_program_targets (user_id);
create index if not exists calendar_program_targets_session_idx on public.calendar_program_targets (session_id);

create table if not exists public.calendar_target_evaluations (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    target_id uuid not null references public.calendar_program_targets(id) on delete cascade,
    evaluated_on date not null,
    current_value numeric,
    expected_value numeric,
    status text not null check (status in ('achieved', 'ahead', 'on_track', 'behind', 'no_data')),
    evidence jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default now(),
    unique (target_id, evaluated_on)
);
create index if not exists calendar_target_evaluations_user_idx on public.calendar_target_evaluations (user_id);

alter table public.calendar_program_targets enable row level security;
alter table public.calendar_target_evaluations enable row level security;
create policy "Users read own targets" on public.calendar_program_targets for select to authenticated using ((select auth.uid()) = user_id);
create policy "Users add own targets" on public.calendar_program_targets for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Users update own targets" on public.calendar_program_targets for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Users delete own targets" on public.calendar_program_targets for delete to authenticated using ((select auth.uid()) = user_id);
create policy "Users read own evaluations" on public.calendar_target_evaluations for select to authenticated using ((select auth.uid()) = user_id);
create policy "Users add own evaluations" on public.calendar_target_evaluations for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Users update own evaluations" on public.calendar_target_evaluations for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop index if exists public.calendar_session_adjustments_week_key;
create unique index calendar_session_adjustments_week_key
    on public.calendar_session_adjustments (program_id, rule_id, exercise_key)
    where rule_id in ('R4', 'T1');

create or replace function public.plan_target_current(p_user_id uuid, p_kind text, p_exercise text, p_reps integer, p_distance_km numeric, p_as_of timestamptz default now())
returns numeric
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
    v_e1rm numeric;
begin
    if p_kind = 'lift_rm' then
        v_e1rm := public.plan_best_e1rm(p_user_id, public.plan_name_key(p_exercise), p_as_of - interval '42 days', p_as_of + interval '1 second');
        return case when v_e1rm is null then null
                    else floor(v_e1rm * (1.0278 - 0.0278 * coalesce(p_reps, 1)) * 2) / 2 end;
    elsif p_kind = 'run_time' then
        return (
            select round(min(r.s / r.km * p_distance_km))
            from (
                select sum(st.distance_km) as km, sum(st.duration_s) as s
                from public.workouts w
                join public.sets st on st.workout_id = w.id
                join public.exercises e on e.id = st.exercise_id
                where w.user_id = p_user_id
                  and w.start_time >= p_as_of - interval '56 days' and w.start_time < p_as_of + interval '1 second'
                  and st.distance_km > 0 and st.duration_s > 0
                  and e.name ~* '(^|[^a-z])(run|running|jog|jogging|treadmill|corrida)([^a-z]|$)'
                group by w.id
            ) r
            where r.km >= p_distance_km * 0.98);
    end if;
    return null;
end;
$$;

create or replace function public.plan_target_expected(p_baseline numeric, p_baseline_date date, p_target numeric, p_target_date date, p_on date)
returns numeric language sql immutable set search_path = '' as $$
    select case
        when p_baseline is null or p_baseline_date is null then null
        when p_on >= p_target_date then p_target
        when p_on <= p_baseline_date then p_baseline
        else round(p_baseline + (p_target - p_baseline) * (p_on - p_baseline_date)::numeric / greatest(p_target_date - p_baseline_date, 1), 1) end;
$$;

create or replace function public.plan_target_status(p_direction text, p_current numeric, p_expected numeric, p_target numeric, p_unit text)
returns text language sql immutable set search_path = '' as $$
    select case
        when p_current is null then 'no_data'
        when (p_direction = 'increase' and p_current >= p_target) or (p_direction = 'decrease' and p_current <= p_target) then 'achieved'
        when p_expected is null then 'on_track'
        when p_direction = 'increase' and p_current >= p_expected + abs(p_target) * 0.01 then 'ahead'
        when p_direction = 'decrease' and p_current <= p_expected - abs(p_target) * 0.01 then 'ahead'
        when p_direction = 'increase' and p_current >= p_expected - abs(p_target) * 0.01 then 'on_track'
        when p_direction = 'decrease' and p_current <= p_expected + abs(p_target) * 0.01 then 'on_track'
        else 'behind' end;
$$;

create or replace function public.plan_evaluate_targets(p_user_id uuid, p_timezone text default 'UTC')
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_tz text := coalesce(nullif(btrim(p_timezone), ''), 'UTC');
    v_today date;
    v_week date;
    v_count integer := 0;
    t record;
    v_cur numeric;
    v_exp numeric;
    v_status text;
begin
    if auth.uid() is not null and auth.uid() <> p_user_id then
        raise exception 'not allowed to evaluate another user''s targets' using errcode = '42501';
    end if;
    begin
        perform now() at time zone v_tz;
    exception when others then
        v_tz := 'UTC';
    end;
    v_today := (now() at time zone v_tz)::date;
    v_week := date_trunc('week', v_today)::date;

    for t in
        select tg.* from public.calendar_program_targets tg
        join public.calendar_programs p on p.id = tg.program_id and not p.is_archived
        where tg.user_id = p_user_id and tg.kind <> 'custom'
    loop
        v_cur := public.plan_target_current(p_user_id, t.kind, t.exercise_name, t.reps, t.distance_km);
        if t.baseline_value is null and v_cur is not null then
            update public.calendar_program_targets set baseline_value = v_cur, baseline_date = v_today where id = t.id;
            t.baseline_value := v_cur;
            t.baseline_date := v_today;
        end if;
        v_exp := public.plan_target_expected(t.baseline_value, t.baseline_date, t.target_value, t.target_date, v_today);
        v_status := public.plan_target_status(t.direction, v_cur, v_exp, t.target_value, t.unit);

        insert into public.calendar_target_evaluations (user_id, target_id, evaluated_on, current_value, expected_value, status)
        values (p_user_id, t.id, v_week, v_cur, v_exp, v_status)
        on conflict (target_id, evaluated_on) do update
            set current_value = excluded.current_value, expected_value = excluded.expected_value,
                status = case when public.calendar_target_evaluations.status = 'achieved' then 'achieved' else excluded.status end;
        v_count := v_count + 1;

        if v_status = 'behind' and exists (
            select 1 from public.calendar_target_evaluations e
            where e.target_id = t.id and e.evaluated_on = v_week - 7 and e.status = 'behind') then
            insert into public.calendar_session_adjustments
                (user_id, program_id, session_id, source, rule_id, exercise_key, reason, evidence, status)
            values (p_user_id, t.program_id, null, 'rule', 'T1', 'target:' || t.id || ':' || v_week,
                    format('%s has been behind schedule for two weeks (now %s, expected %s). Review the block.',
                           t.label, public.plan_target_fmt(v_cur, t.unit), public.plan_target_fmt(v_exp, t.unit)),
                    jsonb_build_object('target_id', t.id, 'current', v_cur, 'expected', v_exp), 'proposed')
            on conflict do nothing;
        end if;
    end loop;
    return v_count;
end;
$$;

create or replace function public.plan_target_fmt(p_value numeric, p_unit text)
returns text language sql immutable set search_path = '' as $$
    select case
        when p_value is null then '—'
        when p_unit = 's' then
            case when p_value >= 3600 then (floor(p_value / 3600))::int::text || ':' || lpad((floor(p_value / 60)::int % 60)::text, 2, '0') || ':' || lpad((round(p_value)::int % 60)::text, 2, '0')
                 else (floor(p_value / 60))::int::text || ':' || lpad((round(p_value)::int % 60)::text, 2, '0') end
        when p_unit = 'kg' then public.plan_num_text(p_value) || ' kg'
        else public.plan_num_text(p_value) end;
$$;

create or replace function public.plan_progress(p_program_id uuid, p_timezone text default 'UTC')
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
    v_tz text := coalesce(nullif(btrim(p_timezone), ''), 'UTC');
    v_today date;
    p public.calendar_programs%rowtype;
    v_targets jsonb;
    v_ach jsonb := '[]'::jsonb;
    v_stats jsonb;
    v_done integer;
    v_due integer;
    v_end date;
begin
    begin
        perform now() at time zone v_tz;
    exception when others then
        v_tz := 'UTC';
    end;
    v_today := (now() at time zone v_tz)::date;

    select * into p from public.calendar_programs where id = p_program_id;
    if not found then return null; end if;
    v_end := p.start_date + p.duration_weeks * 7 - 1;

    select coalesce(jsonb_agg(x order by (x ->> 'target_date'), (x ->> 'label')), '[]'::jsonb) into v_targets
    from (
        select jsonb_build_object(
            'id', tg.id, 'kind', tg.kind, 'label', tg.label, 'unit', tg.unit, 'direction', tg.direction,
            'target', tg.target_value, 'target_text', public.plan_target_fmt(tg.target_value, tg.unit),
            'target_date', tg.target_date, 'baseline', tg.baseline_value,
            'baseline_text', public.plan_target_fmt(tg.baseline_value, tg.unit),
            'current', c.cur, 'current_text', public.plan_target_fmt(c.cur, tg.unit),
            'expected', c.exp, 'expected_text', public.plan_target_fmt(c.exp, tg.unit),
            'status', case when ev.achieved then 'achieved' else public.plan_target_status(tg.direction, c.cur, c.exp, tg.target_value, tg.unit) end,
            'progress', case
                when c.cur is null then null
                when tg.baseline_value is null or tg.baseline_value = tg.target_value then case when public.plan_target_status(tg.direction, c.cur, null, tg.target_value, tg.unit) = 'achieved' then 1 else 0 end
                else greatest(0, least(1, round((c.cur - tg.baseline_value) / (tg.target_value - tg.baseline_value), 3))) end,
            'checkpoint', case when s.id is not null then jsonb_build_object('session_id', s.id, 'title', s.title, 'date', s.session_date, 'status', s.status) end,
            'notes', tg.notes) as x
        from public.calendar_program_targets tg
        cross join lateral (
            select public.plan_target_current(tg.user_id, tg.kind, tg.exercise_name, tg.reps, tg.distance_km) as cur
        ) c0
        cross join lateral (
            select c0.cur as cur, public.plan_target_expected(tg.baseline_value, tg.baseline_date, tg.target_value, tg.target_date, v_today) as exp
        ) c
        left join public.calendar_sessions s on s.id = tg.session_id
        cross join lateral (
            select exists (select 1 from public.calendar_target_evaluations e where e.target_id = tg.id and e.status = 'achieved') as achieved
        ) ev
        where tg.program_id = p.id
    ) z;

    v_ach := v_ach || coalesce((
        select jsonb_agg(jsonb_build_object('kind', 'target', 'icon', 'trophy', 'title', tg.label || ' reached',
                                            'detail', 'Goal ' || public.plan_target_fmt(tg.target_value, tg.unit) || ' by ' || to_char(tg.target_date, 'DD Mon'),
                                            'date', e.first_on))
        from public.calendar_program_targets tg
        join lateral (select min(evaluated_on) as first_on from public.calendar_target_evaluations e
                      where e.target_id = tg.id and e.status = 'achieved') e on e.first_on is not null
        where tg.program_id = p.id), '[]'::jsonb);

    v_ach := v_ach || coalesce((
        with lifts as (
            select distinct public.plan_name_key(x ->> 'name') as key, split_part(x ->> 'name', ':', 1) as name
            from public.calendar_sessions cs, jsonb_array_elements(coalesce(cs.details -> 'exercises', '[]'::jsonb)) x
            where cs.program_id = p.id and x ? 'load_kg'
        ), sets as (
            select l.key, l.name, w.start_time, st.weight_kg / (1.0278 - 0.0278 * st.reps) as e1rm, st.weight_kg, st.reps
            from lifts l
            join public.exercises e on e.user_id = p.user_id and public.plan_name_key(e.name) = l.key
            join public.sets st on st.exercise_id = e.id
            join public.workouts w on w.id = st.workout_id
            where coalesce(st.set_type, 'normal') <> 'warmup' and st.reps between 1 and 10 and st.weight_kg > 0
        ), prior_best as (
            select key, max(e1rm) as best from sets where start_time < p.start_date::timestamp at time zone v_tz group by key
        ), since_start as (
            select distinct on (key) key, name, e1rm, weight_kg, reps, start_time from sets
            where start_time >= p.start_date::timestamp at time zone v_tz order by key, e1rm desc
        )
        select jsonb_agg(jsonb_build_object('kind', 'pr', 'icon', 'trending-up',
                    'title', 'New ' || a.name || ' best',
                    'detail', public.plan_num_text(a.weight_kg) || ' kg × ' || a.reps || ' (e1RM ' || public.plan_num_text(round(a.e1rm::numeric, 1)) || ' kg, was ' || public.plan_num_text(round(b.best::numeric, 1)) || ' kg)',
                    'date', (a.start_time at time zone v_tz)::date))
        from since_start a join prior_best b on b.key = a.key
        where a.e1rm > b.best * 1.005), '[]'::jsonb);

    v_ach := v_ach || coalesce((
        select jsonb_agg(jsonb_build_object('kind', 'benchmark', 'icon', 'ribbon', 'title', cs.title, 'detail', 'Benchmark done', 'date', cs.session_date))
        from public.calendar_sessions cs
        where cs.program_id = p.id and cs.protected and cs.workout_id is not null and cs.status in ('completed', 'partial', 'swapped')), '[]'::jsonb);

    select count(*) filter (where status in ('completed', 'partial', 'swapped')),
           count(*) filter (where session_date <= v_today)
    into v_done, v_due
    from public.calendar_sessions where program_id = p.id;

    v_ach := v_ach || coalesce((
        select jsonb_agg(jsonb_build_object('kind', 'sessions', 'icon', 'checkmark-done', 'title', m || ' sessions done', 'detail', 'Keep the streak going', 'date', d))
        from (
            select m, (select session_date from (
                        select session_date, row_number() over (order by session_date) rn
                        from public.calendar_sessions where program_id = p.id and status in ('completed', 'partial', 'swapped')) q where rn = m) as d
            from unnest(array[1, 10, 25, 50, 100]) m
            where m <= v_done) z), '[]'::jsonb);

    v_ach := v_ach || coalesce((
        select jsonb_agg(jsonb_build_object('kind', 'week', 'icon', 'calendar', 'title', 'Week ' || wk || ' complete', 'detail', 'Every planned session done', 'date', last_day))
        from (
            select ((session_date - p.start_date) / 7 + 1) as wk, max(session_date) as last_day,
                   bool_and(status in ('completed', 'partial', 'swapped')) as all_done
            from public.calendar_sessions where program_id = p.id
            group by 1 having max(session_date) < v_today) w
        where all_done), '[]'::jsonb);

    select coalesce(jsonb_agg(a order by (a ->> 'date') desc nulls last), '[]'::jsonb) into v_ach from jsonb_array_elements(v_ach) a;

    v_stats := jsonb_build_object(
        'sessions_done', v_done, 'sessions_due', v_due,
        'adherence', case when v_due > 0 then round(v_done::numeric / v_due, 3) end,
        'week', least(greatest((v_today - p.start_date) / 7 + 1, 1), p.duration_weeks), 'weeks', p.duration_weeks);

    return jsonb_build_object(
        'program_id', p.id, 'program', p.name,
        'objective', p.definition -> 'overview' ->> 'objective',
        'target_outcome', p.definition -> 'overview' ->> 'target_outcome',
        'event_name', coalesce(p.event_name, p.name), 'event_date', coalesce(p.event_date, v_end),
        'days_to_event', coalesce(p.event_date, v_end) - v_today,
        'targets', v_targets, 'achievements', v_ach, 'stats', v_stats);
end;
$$;

revoke execute on function public.plan_target_current(uuid, text, text, integer, numeric, timestamptz) from public, anon;
revoke execute on function public.plan_target_expected(numeric, date, numeric, date, date) from public, anon;
revoke execute on function public.plan_target_status(text, numeric, numeric, numeric, text) from public, anon;
revoke execute on function public.plan_evaluate_targets(uuid, text) from public, anon;
revoke execute on function public.plan_target_fmt(numeric, text) from public, anon;
revoke execute on function public.plan_progress(uuid, text) from public, anon;
grant execute on function public.plan_target_current(uuid, text, text, integer, numeric, timestamptz) to authenticated;
grant execute on function public.plan_target_expected(numeric, date, numeric, date, date) to authenticated;
grant execute on function public.plan_target_status(text, numeric, numeric, numeric, text) to authenticated;
grant execute on function public.plan_evaluate_targets(uuid, text) to authenticated;
grant execute on function public.plan_target_fmt(numeric, text) to authenticated;
grant execute on function public.plan_progress(uuid, text) to authenticated;

do $patch$
declare
    v_def text := pg_get_functiondef('public.plan_process_workouts(uuid, text)'::regprocedure);
    v_rules text := pg_get_functiondef('public.plan_apply_rules(uuid, text)'::regprocedure);
    v_old_refresh text := $o$status = case when (x.sc ->> 'adherence')::numeric >= 0.8 then 'completed' else 'partial' end,$o$;
    v_new_refresh text := $n$status = case when cs.status = 'swapped' then 'swapped' when (x.sc ->> 'adherence')::numeric >= 0.8 then 'completed' else 'partial' end,$n$;
    v_old_unmatched text := $o$    select coalesce(jsonb_agg(jsonb_build_object('workout_id', u.id, 'title', u.title, 'date', u.d) order by u.d desc), '[]'::jsonb)$o$;
    v_new_unmatched text := $n$    -- A workout on a planned day that fits no session is what was done that day instead (a swap).
    for r in
        select cs.id as session_id, cs.session_date, cs.title as session_title, cs.mode, cs.details,
               wk.id as workout_id, wk.title as workout_title, wk.start_time, wk.end_time,
               public.plan_score_session(cs.mode, cs.details, public.plan_workout_profile(wk.id)) as sc
        from public.calendar_sessions cs
        join public.calendar_programs p on p.id = cs.program_id and not p.is_archived
        cross join lateral (
            select w2.id, w2.title, w2.start_time, w2.end_time
            from public.workouts w2
            where w2.user_id = p_user_id
              and (w2.start_time at time zone v_tz)::date = cs.session_date
              and not exists (select 1 from public.calendar_sessions l where l.workout_id = w2.id)
            order by w2.start_time
        ) wk
        where cs.user_id = p_user_id
          and cs.status = 'planned' and cs.workout_id is null and cs.link_source is null
          and cs.session_date between v_from and least(v_to, (now() at time zone v_tz)::date)
        order by cs.session_date, cs.title, wk.start_time
    loop
        continue when r.workout_id = any(v_used_w) or r.session_id = any(v_used_s);
        update public.calendar_sessions
        set workout_id = r.workout_id, match_score = (r.sc ->> 'score')::numeric, actual = r.sc -> 'actual',
            adherence = (r.sc ->> 'adherence')::numeric, status = 'swapped',
            completed_at = coalesce(r.end_time, r.start_time), link_source = 'auto', updated_at = now()
        where id = r.session_id;
        v_used_w := v_used_w || r.workout_id;
        v_used_s := v_used_s || r.session_id;
        v_matched := v_matched || jsonb_build_array(jsonb_build_object(
            'session_id', r.session_id, 'session_date', r.session_date, 'session_title', r.session_title,
            'workout_title', r.workout_title, 'workout_date', r.session_date, 'status', 'swapped'));
    end loop;

    select coalesce(jsonb_agg(jsonb_build_object('workout_id', u.id, 'title', u.title, 'date', u.d) order by u.d desc), '[]'::jsonb)$n$;
    v_old_return text := $o$    v_adjusted := public.plan_apply_rules(p_user_id, v_tz);$o$;
    v_new_return text := $n$    v_adjusted := public.plan_apply_rules(p_user_id, v_tz);
    perform public.plan_evaluate_targets(p_user_id, v_tz);$n$;
begin
    if strpos(v_def, v_old_refresh) = 0 or strpos(v_def, v_old_unmatched) = 0 or strpos(v_def, v_old_return) = 0 then
        raise exception 'plan_process_workouts does not have the expected shape';
    end if;
    v_def := replace(replace(replace(v_def, v_old_refresh, v_new_refresh), v_old_unmatched, v_new_unmatched), v_old_return, v_new_return);
    execute v_def;

    if strpos(v_rules, $o$and cs.status in ('completed', 'partial')$o$) = 0 then
        raise exception 'plan_apply_rules does not have the expected shape';
    end if;
    execute replace(v_rules, $o$and cs.status in ('completed', 'partial')$o$, $n$and cs.status in ('completed', 'partial', 'swapped')$n$);
end
$patch$;