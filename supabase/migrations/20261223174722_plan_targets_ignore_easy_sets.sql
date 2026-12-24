-- Easy sets and easy runs only prove a minimum, so they must not make a goal look like it went backwards.
-- During a plan a result counts when it at least matches the best from just before the plan (42 days for
-- lifts, 56 for runs), or when it was a real effort: a set at RPE 9 or higher, or a benchmark, test or race.
-- Otherwise there is no current value yet and the goal reads as not tested.
create or replace function public.plan_target_current(p_user_id uuid, p_kind text, p_exercise text, p_reps integer, p_distance_km numeric,
                                                      p_as_of timestamptz default now(), p_from timestamptz default null)
returns numeric
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
    v_recent numeric;
    v_prior numeric;
    v_tested numeric;
    v_e1rm numeric;
begin
    if p_kind = 'lift_rm' then
        select max(x.e1rm) filter (where x.start_time >= greatest(p_as_of - interval '42 days', coalesce(p_from, '-infinity'::timestamptz))),
               max(x.e1rm) filter (where x.start_time < p_from and x.start_time >= p_from - interval '42 days'),
               max(x.e1rm) filter (where x.start_time >= p_from and x.tested)
        into v_recent, v_prior, v_tested
        from (
            select w.start_time,
                   st.weight_kg / (1.0278 - 0.0278 * st.reps) as e1rm,
                   coalesce(st.rpe >= 9, false) or exists (
                       select 1 from public.calendar_sessions cs
                       where cs.workout_id = w.id and cs.title ~* '\m(benchmark|test|1rm|2rm|3rm)\M') as tested
            from public.workouts w
            join public.sets st on st.workout_id = w.id
            join public.exercises e on e.id = st.exercise_id
            where w.user_id = p_user_id
              and w.start_time >= least(p_as_of, coalesce(p_from, p_as_of)) - interval '42 days'
              and w.start_time < p_as_of + interval '1 second'
              and coalesce(st.set_type, 'normal') <> 'warmup'
              and st.reps between 1 and 5 and st.weight_kg > 0
              and public.plan_name_key(e.name) = public.plan_name_key(p_exercise)
        ) x;

        v_e1rm := greatest(case when p_from is null or v_prior is null or v_recent >= v_prior then v_recent end, v_tested);
        return case when v_e1rm is null then null
                    else floor(v_e1rm * (1.0278 - 0.0278 * coalesce(p_reps, 1)) * 2) / 2 end;
    elsif p_kind = 'run_time' then
        select min(x.t) filter (where x.start_time >= greatest(p_as_of - interval '56 days', coalesce(p_from, '-infinity'::timestamptz))),
               min(x.t) filter (where x.start_time < p_from and x.start_time >= p_from - interval '56 days'),
               min(x.t) filter (where x.start_time >= p_from and x.tested)
        into v_recent, v_prior, v_tested
        from (
            select r.start_time, r.s / r.km * p_distance_km as t,
                   -- A longer race is paced differently, so it only tests goals close to its own distance.
                   r.km <= p_distance_km * 1.1 and exists (
                       select 1 from public.calendar_sessions cs
                       where cs.workout_id = r.id
                         and (cs.title ~* '\m(benchmark|test|time trial)\M'
                              or (cs.title ~* '\mrace\M' and cs.title !~* 'race[- ]?(pace|order|rhythm|weight|week)'))) as tested
            from (
                select w.id, w.start_time, sum(st.distance_km) as km, sum(st.duration_s) as s
                from public.workouts w
                join public.sets st on st.workout_id = w.id
                join public.exercises e on e.id = st.exercise_id
                where w.user_id = p_user_id
                  and w.start_time >= least(p_as_of, coalesce(p_from, p_as_of)) - interval '56 days'
                  and w.start_time < p_as_of + interval '1 second'
                  and st.distance_km > 0 and st.duration_s > 0
                  and e.name ~* '(^|[^a-z])(run|running|jog|jogging|treadmill|corrida)([^a-z]|$)'
                group by w.id, w.start_time
            ) r
            where r.km >= p_distance_km * 0.98
        ) x;

        return round(least(case when p_from is null or v_prior is null or v_recent <= v_prior then v_recent end, v_tested));
    end if;
    return null;
end;
$$;
