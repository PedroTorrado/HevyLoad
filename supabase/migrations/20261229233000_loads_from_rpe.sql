-- One way to calculate a barbell weight, used by the plan rules, the app and Claude: the lift's max times what a set of so many
-- reps at an RPE takes of it. The max is the average of the three best days, so one very good or bad set doesn't move the plan.

-- The share of a max for a set: the usual RPE table, counted in the reps that were possible. The same table is in lib/effort.ts.
-- Null when more than 12 reps were possible, where the table stops being reliable.
create or replace function public.plan_rep_share(p_reps numeric, p_rpe numeric default 10)
returns numeric language sql immutable set search_path = '' as $$
    select case when n between 1 and 12 then (t[floor(n)::int] + (coalesce(t[floor(n)::int + 1], 0) - t[floor(n)::int]) * (n - floor(n))) / 100 end
    from (select p_reps + 10 - coalesce(p_rpe, 10) as n,
                 array[100, 95.5, 92.2, 89.2, 86.3, 83.7, 81.1, 78.6, 76.2, 73.9, 70.7, 68]::numeric[] as t) x;
$$;

-- The max from sets that have an RPE, or null without any. A set without one says only that the lifter is at least that strong,
-- so it counts when it beats the days that have one, and is not enough to call a planned weight wrong.
create or replace function public.plan_lift_max(p_user_id uuid, p_key text, p_from timestamptz, p_to timestamptz, p_rated_only boolean default true)
returns numeric language sql stable security invoker set search_path = '' as $$
    with days as (
        select w.start_time::date as day, st.rpe is not null as rated,
               max(st.weight_kg::numeric / public.plan_rep_share(st.reps::numeric, st.rpe::numeric)) as kg
        from public.workouts w
        join public.sets st on st.workout_id = w.id
        join public.exercises e on e.id = st.exercise_id
        where w.user_id = p_user_id
          and w.start_time >= p_from and w.start_time < p_to
          and coalesce(st.set_type, 'normal') <> 'warmup'
          and st.reps between 1 and 10 and st.weight_kg > 0
          and (st.rpe is null or st.rpe between 6 and 10)
          and public.plan_name_key(e.name) = p_key
        group by 1, 2
    ), best as (
        select (select avg(kg) from (select kg from days where rated and kg is not null order by kg desc limit 3) top) as rated,
               (select max(kg) from days where not rated) as unrated
    )
    select round(greatest(rated, unrated), 1) from best where rated is not null or not p_rated_only;
$$;

create or replace function public.plan_best_e1rm(p_user_id uuid, p_key text, p_from timestamptz, p_to timestamptz)
returns numeric language sql stable security invoker set search_path = '' as $$
    select public.plan_lift_max(p_user_id, p_key, p_from, p_to, false);
$$;

-- For each planned barbell lift, the weight that fits its reps and RPE. Lifts without an RPE or a known max are
-- left out, and so are weights with a condition, such as "150 kg, no straps", which are light or heavy on purpose.
create or replace function public.plan_fit_loads(p_exercises jsonb)
returns jsonb language sql stable security invoker set search_path = '' as $$
    select coalesce(jsonb_agg(jsonb_build_object('index', i - 1, 'name', name, 'load_kg', lo, 'load_kg_max', hi, 'fits_kg', round(max_kg * share, 1), 'max_kg', max_kg,
                                                 'fits', max_kg * share between lo * 0.96 and hi * 1.04) order by i), '[]'::jsonb)
    from (
        select i, e ->> 'name' as name, (load ->> 'lo')::numeric as lo, (load ->> 'hi')::numeric as hi,
               public.plan_rep_share((reps ->> 'max')::numeric, (e ->> 'rpe')::numeric) as share,
               public.plan_lift_max(auth.uid(), public.plan_name_key(e ->> 'name'), now() - interval '42 days', now()) as max_kg
        from jsonb_array_elements(case when jsonb_typeof(p_exercises) = 'array' then p_exercises else '[]'::jsonb end) with ordinality x(e, i)
        cross join lateral (select public.plan_parse_load(e ->> 'load') as load, public.plan_parse_reps(e ->> 'reps') as reps) parsed
        where jsonb_typeof(e -> 'rpe') = 'number' and load is not null and reps is not null
          and e ->> 'load' ~* 'kg\s*$'
          and public.plan_name_key(e ->> 'name') ~ 'barbell'
    ) lifts
    where share is not null and max_kg is not null;
$$;

revoke execute on function public.plan_rep_share(numeric, numeric) from public, anon;
revoke execute on function public.plan_lift_max(uuid, text, timestamptz, timestamptz, boolean) from public, anon;
revoke execute on function public.plan_fit_loads(jsonb) from public, anon;
grant execute on function public.plan_rep_share(numeric, numeric) to authenticated;
grant execute on function public.plan_lift_max(uuid, text, timestamptz, timestamptz, boolean) to authenticated;
grant execute on function public.plan_fit_loads(jsonb) to authenticated;

-- A strength goal also says which lift it is about and how strong the lifter is now, so a workout can show both.
do $patch$
declare
    v_prog text := pg_get_functiondef('public.plan_progress(uuid, text)'::regprocedure);
    v_old constant text := $o$'id', tg.id, 'kind', tg.kind, 'label', tg.label,$o$;
begin
    if strpos(v_prog, v_old) = 0 then raise exception 'plan_progress does not have the expected shape'; end if;
    execute replace(v_prog, v_old, v_old || $n$
            'exercise', tg.exercise_name, 'reps', tg.reps,
            'max_kg', case when tg.kind = 'lift_rm' then public.plan_lift_max(tg.user_id, public.plan_name_key(tg.exercise_name), now() - interval '42 days', now()) end,$n$);
end
$patch$;

-- After a workout, a new max scales the next weight. A plan that builds up already counts on that gain, so a barbell weight that
-- still fits its reps and RPE stays, and one that doesn't is never moved past the weight that fits.
do $patch$
declare
    v_rules text := pg_get_functiondef('public.plan_apply_rules(uuid, text)'::regprocedure);
    v_declare constant text := '    v_raw numeric;';
    v_scale constant text := '                v_raw := public.plan_round_25(v_cur * v_pct) - v_load;';
begin
    if strpos(v_rules, v_declare) = 0 or strpos(v_rules, v_scale) = 0 then raise exception 'plan_apply_rules does not have the expected shape'; end if;
    v_rules := replace(v_rules, v_declare, v_declare || $n$
    v_fit numeric;$n$);
    execute replace(v_rules, v_scale, v_scale || $n$
                v_fit := case when v_key ~ 'barbell' and jsonb_typeof(t.ex -> 'rpe') = 'number' then
                    public.plan_lift_max(p_user_id, v_key, ts.start_time - interval '42 days', ts.start_time + interval '1 second')
                    * public.plan_rep_share((t.ex ->> 'reps_max')::numeric, (t.ex ->> 'rpe')::numeric) end;
                if v_fit is not null then
                    v_raw := case when v_fit between v_load * 0.96 and coalesce(v_hi, v_load) * 1.04 then 0
                                  when v_raw > 0 then least(v_raw, greatest(public.plan_round_25(v_fit) - coalesce(v_hi, v_load), 0))
                                  else greatest(v_raw, least(public.plan_round_25(v_fit) - v_load, 0)) end;
                end if;$n$);
end
$patch$;
