-- New Supabase projects no longer open new tables to the app by themselves, so say who may use what.
-- The access rules still limit each person to their own rows. Nobody needs these tables without signing in.
revoke all on public.profiles, public.workouts, public.exercises, public.sets, public.training_programs, public.program_session_logs,
    public.calendar_programs, public.calendar_sessions, public.calendar_program_suggestions, public.calendar_session_adjustments,
    public.calendar_program_targets, public.calendar_target_evaluations, public.body_measurements, public.sync_runs from anon;
grant select, insert, update, delete on public.profiles, public.workouts, public.exercises, public.sets, public.training_programs, public.program_session_logs,
    public.calendar_programs, public.calendar_sessions, public.calendar_program_suggestions, public.calendar_session_adjustments,
    public.calendar_program_targets, public.calendar_target_evaluations, public.body_measurements, public.sync_runs to authenticated;
revoke execute on function public.activate_training_program(uuid) from public, anon;
grant execute on function public.activate_training_program(uuid) to authenticated;

-- "(select auth.uid())" is worked out once for each query, "auth.uid()" once for each row. The rules stay the same.
do $$
declare
    p record;
    v_new constant text := '((select auth.uid()) = user_id)';
begin
    for p in select tablename, policyname, qual, with_check from pg_policies
             where schemaname = 'public' and '(auth.uid() = user_id)' in (qual, with_check) loop
        execute format('alter policy %I on public.%I %s %s', p.policyname, p.tablename,
            case when p.qual = '(auth.uid() = user_id)' then 'using ' || v_new end,
            case when p.with_check = '(auth.uid() = user_id)' then 'with check ' || v_new end);
    end loop;
end $$;
alter policy "Users can manage own profile" on public.profiles using ((select auth.uid()) = id);

-- Links between tables that had no index.
create index if not exists sets_user_id_idx on public.sets (user_id);
create index if not exists program_session_logs_user_id_idx on public.program_session_logs (user_id);
create index if not exists program_session_logs_workout_id_idx on public.program_session_logs (workout_id);
create index if not exists calendar_program_suggestions_user_id_idx on public.calendar_program_suggestions (user_id);

/** Every account gets a profile, and the very first one runs this HevyLoad: it can invite the others. */
create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path = '' as $$
begin
    insert into public.profiles (id, full_name, date_of_birth)
    values (new.id, new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'date_of_birth');
    if not exists (select 1 from auth.users where id <> new.id) then
        insert into public.app_owners (user_id) values (new.id) on conflict do nothing;
    end if;
    return new;
end;
$$;
