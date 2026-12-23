alter table public.calendar_sessions
    add column if not exists protected boolean not null default false,
    add column if not exists rules_workout_id uuid;

create table if not exists public.calendar_session_adjustments (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    program_id uuid not null references public.calendar_programs(id) on delete cascade,
    session_id uuid references public.calendar_sessions(id) on delete cascade,
    source text not null default 'rule' check (source in ('rule', 'review', 'user')),
    rule_id text,
    exercise_key text,
    before jsonb,
    after jsonb,
    reason text not null,
    evidence jsonb not null default '{}'::jsonb,
    status text not null check (status in ('applied', 'proposed', 'reverted', 'rejected')),
    triggered_by_workout_id uuid references public.workouts(id) on delete set null,
    created_at timestamptz not null default now(),
    decided_at timestamptz
);

create index if not exists calendar_session_adjustments_session_idx on public.calendar_session_adjustments (session_id);
create index if not exists calendar_session_adjustments_user_idx on public.calendar_session_adjustments (user_id, created_at desc);
create index if not exists calendar_session_adjustments_program_idx on public.calendar_session_adjustments (program_id);
create index if not exists calendar_session_adjustments_workout_idx on public.calendar_session_adjustments (triggered_by_workout_id);
create unique index if not exists calendar_session_adjustments_once_key
    on public.calendar_session_adjustments (session_id, rule_id, exercise_key, triggered_by_workout_id)
    where triggered_by_workout_id is not null;
create unique index if not exists calendar_session_adjustments_week_key
    on public.calendar_session_adjustments (program_id, rule_id, exercise_key)
    where rule_id = 'R4';

alter table public.calendar_session_adjustments enable row level security;
create policy "Users read own adjustments" on public.calendar_session_adjustments
    for select to authenticated using ((select auth.uid()) = user_id);
create policy "Users add own adjustments" on public.calendar_session_adjustments
    for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Users update own adjustments" on public.calendar_session_adjustments
    for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create or replace function public.plan_num_text(p numeric)
returns text language sql immutable set search_path = '' as $$
    select case when p is null then null
                when p = trunc(p) then trunc(p)::text
                else rtrim(rtrim(round(p, 2)::text, '0'), '.') end;
$$;

create or replace function public.plan_round_25(p numeric)
returns numeric language sql immutable set search_path = '' as $$
    select round(p / 2.5) * 2.5;
$$;

create or replace function public.plan_parse_load(p_text text)
returns jsonb language sql immutable set search_path = '' as $$
    select case when m is null then null
                else jsonb_build_object('lo', m[1]::numeric, 'hi', coalesce(m[2]::numeric, m[1]::numeric)) end
    from (select regexp_match(coalesce(p_text, ''),
            '^\s*~?\s*(\d+(?:\.\d+)?)(?:\s*[-–]\s*(\d+(?:\.\d+)?))?\s*kg\M(?!\s*/\s*(?:hand|arm|side|leg))', 'i') as m) x;
$$;

create or replace function public.plan_set_load_text(p_text text, p_lo numeric, p_hi numeric)
returns text language sql immutable set search_path = '' as $$
    select regexp_replace(p_text,
        '^\s*~?\s*\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?\s*kg',
        case when p_hi is null or p_hi = p_lo then public.plan_num_text(p_lo) || ' kg'
             else public.plan_num_text(p_lo) || '-' || public.plan_num_text(p_hi) || ' kg' end,
        'i');
$$;

create or replace function public.plan_parse_reps(p_text text)
returns jsonb language sql immutable set search_path = '' as $$
    select case when m is null then null
                else jsonb_build_object('min', m[1]::int, 'max', coalesce(m[2]::int, m[1]::int)) end
    from (select regexp_match(coalesce(p_text, ''),
            '^\s*(\d{1,3})(?:\s*[-–]\s*(\d{1,3}))?\s*(?:/\s*(?:arm|side|leg|hand))?\s*$', 'i') as m) x;
$$;

create or replace function public.plan_is_protected_title(p_title text)
returns boolean language sql immutable set search_path = '' as $$
    select coalesce(p_title, '') ~* '\m(benchmark|test|1rm|2rm|3rm|deload|taper|time trial|simulation|race week|openers)\M'
        or (coalesce(p_title, '') ~* '\mrace\M' and coalesce(p_title, '') !~* 'race[- ]?(pace|order|rhythm|weight)');
$$;

create or replace function public.plan_best_e1rm(p_user_id uuid, p_key text, p_from timestamptz, p_to timestamptz)
returns numeric language sql stable security invoker set search_path = '' as $$
    select round(max(st.weight_kg / (1.0278 - 0.0278 * st.reps))::numeric, 1)
    from public.workouts w
    join public.sets st on st.workout_id = w.id
    join public.exercises e on e.id = st.exercise_id
    where w.user_id = p_user_id
      and w.start_time >= p_from and w.start_time < p_to
      and coalesce(st.set_type, 'normal') <> 'warmup'
      and st.reps between 1 and 10 and st.weight_kg > 0
      and public.plan_name_key(e.name) = p_key;
$$;

create or replace function public.plan_structure_details(p_details jsonb, p_user_id uuid, p_old jsonb default null)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
    v_out jsonb := '[]'::jsonb;
    v_ex jsonb;
    v_i integer;
    v_load jsonb;
    v_reps jsonb;
    v_pct numeric;
    v_basis numeric;
begin
    if p_details is null or jsonb_typeof(p_details -> 'exercises') <> 'array' then
        return p_details;
    end if;

    for v_ex, v_i in select e, i::int from jsonb_array_elements(p_details -> 'exercises') with ordinality t(e, i) loop
        if jsonb_typeof(v_ex) <> 'object' then
            v_out := v_out || jsonb_build_array(v_ex);
            continue;
        end if;
        v_load := public.plan_parse_load(v_ex ->> 'load');
        v_reps := public.plan_parse_reps(v_ex ->> 'reps');

        v_ex := v_ex - 'load_kg' - 'load_kg_max' - 'reps_min' - 'reps_max'
            || case when v_load is not null then jsonb_build_object('load_kg', v_load -> 'lo')
                        || case when (v_load ->> 'hi')::numeric > (v_load ->> 'lo')::numeric then jsonb_build_object('load_kg_max', v_load -> 'hi') else '{}'::jsonb end
                    else '{}'::jsonb end
            || case when v_reps is not null then jsonb_build_object('reps_min', v_reps -> 'min', 'reps_max', v_reps -> 'max') else '{}'::jsonb end;

        if jsonb_typeof(v_ex -> 'rpe') = 'string' and (v_ex ->> 'rpe') ~ '^\s*\d+(\.\d+)?' then
            v_ex := jsonb_set(v_ex, '{rpe}', to_jsonb((regexp_match(v_ex ->> 'rpe', '(\d+(?:\.\d+)?)'))[1]::numeric));
        end if;

        v_pct := case when jsonb_typeof(v_ex -> 'intensity_pct') = 'number' then (v_ex ->> 'intensity_pct')::numeric end;
        if v_pct > 1.5 then v_pct := v_pct / 100; end if;
        if v_load is null then
            v_ex := v_ex - 'intensity_pct' - 'e1rm_basis';
        elsif v_pct is not null and (p_old is null
              or (p_details -> 'exercises' -> (v_i - 1) ->> 'load_kg')::numeric = (v_load ->> 'lo')::numeric) then
            v_ex := jsonb_set(v_ex, '{intensity_pct}', to_jsonb(round(v_pct, 4)));
        else
            v_basis := public.plan_best_e1rm(p_user_id, public.plan_name_key(v_ex ->> 'name'), now() - interval '42 days', now());
            v_ex := v_ex - 'intensity_pct' - 'e1rm_basis';
            if v_basis > 0 and (v_load ->> 'lo')::numeric / v_basis between 0.3 and 1.1 then
                v_ex := v_ex || jsonb_build_object('intensity_pct', round((v_load ->> 'lo')::numeric / v_basis, 4), 'e1rm_basis', v_basis);
            end if;
        end if;
        v_out := v_out || jsonb_build_array(v_ex);
    end loop;

    return jsonb_set(p_details, '{exercises}', v_out);
end;
$$;

create or replace function public.calendar_sessions_structure()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
    new.details := public.plan_structure_details(new.details, new.user_id, case when tg_op = 'UPDATE' then old.details end);
    new.protected := case when jsonb_typeof(new.details -> 'protected') = 'boolean' then (new.details ->> 'protected')::boolean
                          else public.plan_is_protected_title(new.title) end;
    return new;
end;
$$;

drop trigger if exists calendar_sessions_structure on public.calendar_sessions;
create trigger calendar_sessions_structure
    before insert or update of details, title on public.calendar_sessions
    for each row execute function public.calendar_sessions_structure();

update public.calendar_sessions set details = details;

create or replace function public.plan_write_change(p_session_id uuid, p_change jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
    v_details jsonb;
    v_i integer;
begin
    select details into v_details from public.calendar_sessions where id = p_session_id;
    if not found then return; end if;

    if p_change ->> 'kind' = 'load' then
        v_i := (p_change ->> 'index')::int;
        if public.plan_name_key(v_details -> 'exercises' -> v_i ->> 'name') <> public.plan_name_key(p_change ->> 'name') then
            select i::int - 1 into v_i
            from jsonb_array_elements(v_details -> 'exercises') with ordinality t(e, i)
            where public.plan_name_key(e ->> 'name') = public.plan_name_key(p_change ->> 'name')
            order by i limit 1;
        end if;
        if v_i is null then return; end if;
        v_details := jsonb_set(v_details, array['exercises', v_i::text, 'load'], to_jsonb(p_change ->> 'load'));
        v_details := jsonb_set(v_details, array['exercises', v_i::text, 'load_kg'], p_change -> 'load_kg');
        if p_change ? 'load_kg_max' and p_change -> 'load_kg_max' <> 'null'::jsonb then
            v_details := jsonb_set(v_details, array['exercises', v_i::text, 'load_kg_max'], p_change -> 'load_kg_max');
        end if;
    elsif p_change ->> 'kind' = 'pace' then
        v_details := jsonb_set(v_details, '{pace}', to_jsonb(p_change ->> 'pace'));
    elsif p_change ->> 'kind' = 'notes' then
        v_details := jsonb_set(v_details, '{notes}', to_jsonb(p_change ->> 'notes'));
    else
        return;
    end if;

    update public.calendar_sessions set details = v_details, updated_at = now() where id = p_session_id;
end;
$$;

create or replace function public.plan_run_kind(p_title text, p_pace text)
returns text language sql immutable set search_path = '' as $$
    select case
        when coalesce(p_title, '') ~* 'easy|recovery|shakeout|zone ?2|long run|run/walk' then 'easy'
        when (coalesce(p_title, '') || ' ' || coalesce(p_pace, '')) ~* 'tempo|interval|threshold|race[- ]pace|speed|engine|\mreps\M' then 'quality'
        end;
$$;

create or replace function public.plan_pace_range(p_pace text)
returns jsonb language sql immutable set search_path = '' as $$
    select case when count(*) = 0 then null
                else jsonb_build_object('fast', min(s), 'slow', max(s)) end
    from (select (m[1])::int * 60 + (m[2])::int as s
          from regexp_matches(coalesce(p_pace, ''), '(?:^|[^\d:])(\d{1,2}):([0-5]\d)(?![\d:])', 'g') as m) x
    where s between 150 and 720;
$$;

create or replace function public.plan_shift_pace_text(p_pace text, p_seconds integer)
returns text
language plpgsql immutable set search_path = '' as $$
declare
    v_out text := '';
    v_rest text := coalesce(p_pace, '');
    v_m text[];
    v_pos integer;
    v_s integer;
begin
    loop
        v_m := regexp_match(v_rest, '(\d{1,2}):([0-5]\d)(?![\d:])');
        exit when v_m is null;
        v_pos := strpos(v_rest, v_m[1] || ':' || v_m[2]);
        v_s := v_m[1]::int * 60 + v_m[2]::int;
        if v_s between 150 and 720 then
            v_s := v_s + p_seconds;
            v_out := v_out || substr(v_rest, 1, v_pos - 1) || (v_s / 60)::text || ':' || lpad((v_s % 60)::text, 2, '0');
        else
            v_out := v_out || substr(v_rest, 1, v_pos - 1) || v_m[1] || ':' || v_m[2];
        end if;
        v_rest := substr(v_rest, v_pos + length(v_m[1] || ':' || v_m[2]));
    end loop;
    return v_out || v_rest;
end;
$$;

create or replace function public.plan_fmt_pace(p_seconds numeric)
returns text language sql immutable set search_path = '' as $$
    select (round(p_seconds)::int / 60)::text || ':' || lpad((round(p_seconds)::int % 60)::text, 2, '0') || '/km';
$$;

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

            select cs.id, cs.session_date, cs.protected, cs.title, (i - 1)::int as idx, ex
            into t
            from public.calendar_sessions cs
            cross join lateral jsonb_array_elements(coalesce(cs.details -> 'exercises', '[]'::jsonb)) with ordinality e(ex, i)
            where cs.program_id = ts.program_id
              and cs.status = 'planned' and cs.workout_id is null
              and cs.session_date between greatest(v_wdate + 1, v_today) and v_wdate + 14
              and public.plan_name_key(ex ->> 'name') = v_key
            order by cs.session_date, i
            limit 1;
            continue when not found;
            continue when t.protected;
            continue when coalesce(jsonb_typeof(t.ex -> 'load_kg'), '') <> 'number';
            continue when exists (select 1 from public.calendar_session_adjustments a
                                  where a.session_id = t.id and a.exercise_key = v_key and a.triggered_by_workout_id = ts.workout_id);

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

create or replace function public.plan_set_adjustment(p_adjustment_id uuid, p_action text)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
    a public.calendar_session_adjustments%rowtype;
begin
    select * into a from public.calendar_session_adjustments
    where id = p_adjustment_id and (auth.uid() is null or user_id = auth.uid());
    if not found then
        raise exception 'adjustment not found' using errcode = '42501';
    end if;

    if p_action = 'undo' and a.status = 'applied' then
        if a.session_id is not null and a.before is not null then
            perform public.plan_write_change(a.session_id, a.before);
        end if;
        update public.calendar_session_adjustments set status = 'reverted', decided_at = now() where id = a.id;
        return jsonb_build_object('id', a.id, 'status', 'reverted');
    elsif p_action = 'accept' and a.status = 'proposed' then
        if a.session_id is not null and a.after is not null then
            perform public.plan_write_change(a.session_id, a.after);
        end if;
        update public.calendar_session_adjustments set status = 'applied', decided_at = now() where id = a.id;
        return jsonb_build_object('id', a.id, 'status', 'applied');
    elsif p_action = 'reject' and a.status = 'proposed' then
        update public.calendar_session_adjustments set status = 'rejected', decided_at = now() where id = a.id;
        return jsonb_build_object('id', a.id, 'status', 'rejected');
    end if;
    raise exception 'cannot % an adjustment that is %', p_action, a.status;
end;
$$;

revoke execute on function public.plan_num_text(numeric) from public, anon;
revoke execute on function public.plan_round_25(numeric) from public, anon;
revoke execute on function public.plan_parse_load(text) from public, anon;
revoke execute on function public.plan_set_load_text(text, numeric, numeric) from public, anon;
revoke execute on function public.plan_parse_reps(text) from public, anon;
revoke execute on function public.plan_is_protected_title(text) from public, anon;
revoke execute on function public.plan_best_e1rm(uuid, text, timestamptz, timestamptz) from public, anon;
revoke execute on function public.plan_structure_details(jsonb, uuid, jsonb) from public, anon;
revoke execute on function public.calendar_sessions_structure() from public, anon, authenticated;
revoke execute on function public.plan_write_change(uuid, jsonb) from public, anon;
revoke execute on function public.plan_run_kind(text, text) from public, anon;
revoke execute on function public.plan_pace_range(text) from public, anon;
revoke execute on function public.plan_shift_pace_text(text, integer) from public, anon;
revoke execute on function public.plan_fmt_pace(numeric) from public, anon;
revoke execute on function public.plan_apply_rules(uuid, text) from public, anon;
revoke execute on function public.plan_set_adjustment(uuid, text) from public, anon;
grant execute on function public.plan_num_text(numeric) to authenticated;
grant execute on function public.plan_round_25(numeric) to authenticated;
grant execute on function public.plan_parse_load(text) to authenticated;
grant execute on function public.plan_set_load_text(text, numeric, numeric) to authenticated;
grant execute on function public.plan_parse_reps(text) to authenticated;
grant execute on function public.plan_is_protected_title(text) to authenticated;
grant execute on function public.plan_best_e1rm(uuid, text, timestamptz, timestamptz) to authenticated;
grant execute on function public.plan_structure_details(jsonb, uuid, jsonb) to authenticated;
grant execute on function public.plan_write_change(uuid, jsonb) to authenticated;
grant execute on function public.plan_run_kind(text, text) to authenticated;
grant execute on function public.plan_pace_range(text) to authenticated;
grant execute on function public.plan_shift_pace_text(text, integer) to authenticated;
grant execute on function public.plan_fmt_pace(numeric) to authenticated;
grant execute on function public.plan_apply_rules(uuid, text) to authenticated;
grant execute on function public.plan_set_adjustment(uuid, text) to authenticated;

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
    v_adjusted jsonb := '[]'::jsonb;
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

    v_adjusted := public.plan_apply_rules(p_user_id, v_tz);

    return jsonb_build_object('matched', v_matched, 'refreshed', v_refreshed, 'unmatched_workouts', v_unmatched, 'adjustments', v_adjusted);
end;
$$;