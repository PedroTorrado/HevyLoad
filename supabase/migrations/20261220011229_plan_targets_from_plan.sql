drop function if exists public.plan_target_current(uuid, text, text, integer, numeric, timestamptz);
create or replace function public.plan_target_current(p_user_id uuid, p_kind text, p_exercise text, p_reps integer, p_distance_km numeric,
                                                      p_as_of timestamptz default now(), p_from timestamptz default null)
returns numeric
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
    v_from timestamptz := greatest(p_as_of - interval '42 days', coalesce(p_from, '-infinity'::timestamptz));
    v_e1rm numeric;
begin
    if p_kind = 'lift_rm' then
        v_e1rm := public.plan_best_e1rm(p_user_id, public.plan_name_key(p_exercise), v_from, p_as_of + interval '1 second');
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
                  and w.start_time >= greatest(p_as_of - interval '56 days', coalesce(p_from, '-infinity'::timestamptz))
                  and w.start_time < p_as_of + interval '1 second'
                  and st.distance_km > 0 and st.duration_s > 0
                  and e.name ~* '(^|[^a-z])(run|running|jog|jogging|treadmill|corrida)([^a-z]|$)'
                group by w.id
            ) r
            where r.km >= p_distance_km * 0.98);
    end if;
    return null;
end;
$$;
revoke execute on function public.plan_target_current(uuid, text, text, integer, numeric, timestamptz, timestamptz) from public, anon;
grant execute on function public.plan_target_current(uuid, text, text, integer, numeric, timestamptz, timestamptz) to authenticated;

do $patch$
declare
    v_eval text := pg_get_functiondef('public.plan_evaluate_targets(uuid, text)'::regprocedure);
    v_prog text := pg_get_functiondef('public.plan_progress(uuid, text)'::regprocedure);
begin
    if strpos(v_eval, $o$select tg.* from public.calendar_program_targets tg$o$) = 0
       or strpos(v_eval, $o$v_cur := public.plan_target_current(p_user_id, t.kind, t.exercise_name, t.reps, t.distance_km);$o$) = 0
       or strpos(v_prog, $o$select public.plan_target_current(tg.user_id, tg.kind, tg.exercise_name, tg.reps, tg.distance_km) as cur$o$) = 0 then
        raise exception 'target functions do not have the expected shape';
    end if;
    v_eval := replace(v_eval, $o$select tg.* from public.calendar_program_targets tg$o$,
                              $n$select tg.*, p.start_date as program_start from public.calendar_program_targets tg$n$);
    v_eval := replace(v_eval, $o$v_cur := public.plan_target_current(p_user_id, t.kind, t.exercise_name, t.reps, t.distance_km);$o$,
                              $n$v_cur := public.plan_target_current(p_user_id, t.kind, t.exercise_name, t.reps, t.distance_km, now(), t.program_start::timestamp at time zone v_tz);$n$);
    execute v_eval;
    execute replace(v_prog, $o$select public.plan_target_current(tg.user_id, tg.kind, tg.exercise_name, tg.reps, tg.distance_km) as cur$o$,
                            $n$select public.plan_target_current(tg.user_id, tg.kind, tg.exercise_name, tg.reps, tg.distance_km, now(), p.start_date::timestamp at time zone v_tz) as cur$n$);
end
$patch$;

create or replace function public.plan_max_load(p_text text)
returns numeric language sql immutable set search_path = '' as $$
    select case when p_text ~* '\d\s*kg' then (
        select max(m[1]::numeric) from regexp_matches(p_text, '(\d+(?:\.\d+)?)', 'g') m where m[1]::numeric >= 20)
    end;
$$;

create or replace function public.plan_parse_target_time(p_text text)
returns numeric language sql immutable set search_path = '' as $$
    select coalesce(
        (select (m[1]::numeric * 60 + m[2]::numeric) from regexp_matches(p_text, '(?:target|goal|est\.?)\s*~?\s*(\d{1,3}):(\d{2})', 'i') m),
        (select coalesce(m[2], m[1])::numeric * 60 from regexp_matches(p_text, '(?:target|goal|est\.?)\s*~?\s*(\d{2,3})(?:\s*[-–]\s*(\d{2,3}))?\s*min', 'i') m));
$$;

create or replace function public.plan_derive_targets(p_program_id uuid, p_timezone text default 'UTC')
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
    p public.calendar_programs%rowtype;
    v_tz text := coalesce(nullif(btrim(p_timezone), ''), 'UTC');
    v_start timestamptz;
    v_count integer := 0;
    r record;
    v_base numeric;
begin
    select * into p from public.calendar_programs where id = p_program_id;
    if not found then return 0; end if;
    if auth.uid() is not null and auth.uid() <> p.user_id then
        raise exception 'not allowed to change another user''s program' using errcode = '42501';
    end if;
    if exists (select 1 from public.calendar_program_targets where program_id = p.id and source = 'plan') then
        return 0;
    end if;
    begin
        v_start := p.start_date::timestamp at time zone v_tz;
    exception when others then
        v_tz := 'UTC';
        v_start := p.start_date::timestamp at time zone 'UTC';
    end;

    for r in
        select distinct on (key, reps) *
        from (
            select cs.id as session_id, cs.session_date,
                   split_part(x ->> 'name', ':', 1) as lift,
                   public.plan_name_key(x ->> 'name') as key,
                   (regexp_match(x ->> 'name', '(\d{1,2})\s*RM', 'i'))[1]::int as reps,
                   public.plan_max_load(x ->> 'load') as target
            from public.calendar_sessions cs, jsonb_array_elements(coalesce(cs.details -> 'exercises', '[]'::jsonb)) x
            where cs.program_id = p.id and cs.protected and (x ->> 'name') ~* '\d{1,2}\s*RM'
              and split_part(x ->> 'name', ':', 1) !~ '/'
        ) z
        where reps between 1 and 10 and target is not null
        order by key, reps, session_date desc
    loop
        v_base := public.plan_target_current(p.user_id, 'lift_rm', r.lift, r.reps, null, v_start, null);
        insert into public.calendar_program_targets
            (user_id, program_id, kind, label, exercise_name, reps, target_value, unit, direction,
             baseline_value, baseline_date, target_date, session_id, source)
        values (p.user_id, p.id, 'lift_rm', btrim(r.lift) || ' ' || r.reps || 'RM', btrim(r.lift), r.reps, r.target, 'kg', 'increase',
                case when v_base < r.target then v_base end, case when v_base < r.target then p.start_date end,
                r.session_date, r.session_id, 'plan');
        v_count := v_count + 1;
    end loop;

    for r in
        select distinct on (km) *
        from (
            select cs.id as session_id, cs.session_date, cs.title,
                   (regexp_match(cs.title, '(\d+(?:\.\d+)?)\s*(?:k|km)\M', 'i'))[1]::numeric as km,
                   public.plan_parse_target_time(concat_ws(' ', cs.details ->> 'pace', cs.details ->> 'notes')) as target
            from public.calendar_sessions cs
            where cs.program_id = p.id and cs.protected and cs.mode = 'running'
              and cs.title ~* '(time trial|race|\mtt\M)'
        ) z
        where km is not null and target is not null
        order by km, session_date desc
    loop
        v_base := public.plan_target_current(p.user_id, 'run_time', null, null, r.km, v_start, null);
        insert into public.calendar_program_targets
            (user_id, program_id, kind, label, distance_km, target_value, unit, direction,
             baseline_value, baseline_date, target_date, session_id, source)
        values (p.user_id, p.id, 'run_time', public.plan_num_text(r.km) || ' km', r.km, r.target, 's', 'decrease',
                case when v_base > r.target then v_base end, case when v_base > r.target then p.start_date end,
                r.session_date, r.session_id, 'plan');
        v_count := v_count + 1;
    end loop;
    return v_count;
end;
$$;
revoke execute on function public.plan_max_load(text) from public, anon;
revoke execute on function public.plan_parse_target_time(text) from public, anon;
revoke execute on function public.plan_derive_targets(uuid, text) from public, anon;
grant execute on function public.plan_max_load(text) to authenticated;
grant execute on function public.plan_parse_target_time(text) to authenticated;
grant execute on function public.plan_derive_targets(uuid, text) to authenticated;