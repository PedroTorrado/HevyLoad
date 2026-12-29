-- Estimates a lift's one-rep max from the reps that were possible, not only the reps done: 135 kg x 5 at RPE 7.5 leaves
-- 2.5 reps in reserve, so it counts as 7.5 reps. Before, every set counted as all-out, so a few weeks of planned easier
-- sets looked like lost strength and the plan rules lowered the weights.
-- Sets without an RPE count as before. Above 12 possible reps the formula is no longer reliable, so the RPE is left out.
create or replace function public.plan_best_e1rm(p_user_id uuid, p_key text, p_from timestamptz, p_to timestamptz)
returns numeric language sql stable security invoker set search_path = '' as $$
    select round(max(st.weight_kg / (1.0278 - 0.0278 * (st.reps + case
        when st.rpe between 6 and 10 and st.reps + 10 - st.rpe <= 12 then 10 - st.rpe else 0 end)))::numeric, 1)
    from public.workouts w
    join public.sets st on st.workout_id = w.id
    join public.exercises e on e.id = st.exercise_id
    where w.user_id = p_user_id
      and w.start_time >= p_from and w.start_time < p_to
      and coalesce(st.set_type, 'normal') <> 'warmup'
      and st.reps between 1 and 10 and st.weight_kg > 0
      and public.plan_name_key(e.name) = p_key;
$$;
