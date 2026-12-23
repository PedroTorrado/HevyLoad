create or replace function public.plan_target_current(p_user_id uuid, p_kind text, p_exercise text, p_reps integer, p_distance_km numeric,
                                                      p_as_of timestamptz default now(), p_from timestamptz default null)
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
        select max(st.weight_kg / (1.0278 - 0.0278 * st.reps)) into v_e1rm
        from public.workouts w
        join public.sets st on st.workout_id = w.id
        join public.exercises e on e.id = st.exercise_id
        where w.user_id = p_user_id
          and w.start_time >= greatest(p_as_of - interval '42 days', coalesce(p_from, '-infinity'::timestamptz))
          and w.start_time < p_as_of + interval '1 second'
          and coalesce(st.set_type, 'normal') <> 'warmup'
          and st.reps between 1 and 5 and st.weight_kg > 0
          and public.plan_name_key(e.name) = public.plan_name_key(p_exercise);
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

create or replace function public.plan_target_expected(p_baseline numeric, p_baseline_date date, p_target numeric, p_target_date date, p_on date)
returns numeric language sql immutable set search_path = '' as $$
    select case
        when p_baseline is null or p_baseline_date is null then null
        when p_baseline = p_target then null
        when p_on >= p_target_date then p_target
        when p_on <= p_baseline_date then p_baseline
        else round(p_baseline + (p_target - p_baseline) * (p_on - p_baseline_date)::numeric / greatest(p_target_date - p_baseline_date, 1), 1) end;
$$;

create or replace function public.plan_target_status(p_direction text, p_current numeric, p_expected numeric, p_target numeric, p_unit text)
returns text language sql immutable set search_path = '' as $$
    select case
        when p_current is null then 'no_data'
        when (p_direction = 'increase' and p_current >= p_target) or (p_direction = 'decrease' and p_current <= p_target) then 'achieved'
        when p_expected is null then 'in_progress'
        when p_direction = 'increase' and p_expected >= p_target and p_current < p_target then 'in_progress'
        when p_direction = 'increase' and p_current >= p_expected + abs(p_target) * 0.01 then 'ahead'
        when p_direction = 'decrease' and p_current <= p_expected - abs(p_target) * 0.01 then 'ahead'
        when p_direction = 'increase' and p_current >= p_expected - abs(p_target) * 0.01 then 'on_track'
        when p_direction = 'decrease' and p_current <= p_expected + abs(p_target) * 0.01 then 'on_track'
        else 'behind' end;
$$;

alter table public.calendar_target_evaluations drop constraint if exists calendar_target_evaluations_status_check;
alter table public.calendar_target_evaluations add constraint calendar_target_evaluations_status_check
  check (status in ('achieved', 'ahead', 'on_track', 'in_progress', 'behind', 'no_data'));

do $p$
declare
  d text := pg_get_functiondef('public.plan_derive_targets(uuid, text)'::regprocedure);
  pr text := pg_get_functiondef('public.plan_progress(uuid, text)'::regprocedure);
  pairs text[][] := array[
    [$o$where cs.program_id = p.id and cs.protected and (x ->> 'name') ~* '\d{1,2}\s*RM'$o$, $n$where cs.program_id = p.id and cs.protected and (x ->> 'name') ~* '\d{1,2}\s*RM' and cs.title !~* '(deload|taper|race week)'$n$],
    [$o$order by key, reps, session_date desc$o$, $n$order by key, reps, target desc, session_date desc$n$],
    [$o$case when v_base < r.target then v_base end, case when v_base < r.target then p.start_date end,$o$, $n$v_base, case when v_base is not null then p.start_date end,$n$]];
  i int;
  o text;
  n text;
begin
  for i in 1..array_length(pairs, 1) loop
    if strpos(d, pairs[i][2]) = 0 then
      if strpos(d, pairs[i][1]) = 0 then raise exception 'plan_derive_targets shape %', i; end if;
      d := replace(d, pairs[i][1], pairs[i][2]);
    end if;
  end loop;
  execute d;

  pr := replace(pr, 'public.plan_num_text(a.weight_kg) ||', 'public.plan_num_text(a.weight_kg::numeric) ||');
  pr := replace(pr, $o$'title', m || ' sessions done'$o$, $n$'title', case when m = 1 then 'First session done' else m || ' sessions done' end$n$);
  o := $o$'progress', case
                when c.cur is null then null$o$;
  n := $n$'progress', case
                when c.cur is null then null
                when c.exp is null or (tg.direction = 'increase' and tg.baseline_value >= tg.target_value)
                                   or (tg.direction = 'decrease' and tg.baseline_value <= tg.target_value) then
                    greatest(0, least(1, round(case when tg.direction = 'increase' then c.cur / nullif(tg.target_value, 0)
                                                    else tg.target_value / nullif(c.cur, 0) end, 3)))$n$;
  if strpos(pr, 'tg.baseline_value >= tg.target_value') = 0 then
    if strpos(pr, o) = 0 then raise exception 'plan_progress shape'; end if;
    pr := replace(pr, o, n);
  end if;
  execute pr;
end $p$;