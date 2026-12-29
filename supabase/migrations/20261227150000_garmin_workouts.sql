-- Runs sent to Garmin, and which of a session's steps they came from.
-- details.run_steps holds a run's structured steps. details.run_steps_for holds the pace, distance and time they were written for,
-- so when any of those changes later, by anyone, the steps count as out of date (see cloudflare/run-steps.mjs).

create table public.garmin_workouts (
    session_id uuid primary key references public.calendar_sessions(id) on delete cascade,
    user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
    garmin_workout_id bigint not null check (garmin_workout_id > 0),
    scheduled_for date not null,
    fingerprint text not null check (length(fingerprint) <= 40),
    sent_at timestamptz not null default now()
);
create index garmin_workouts_user_id_idx on public.garmin_workouts (user_id);

alter table public.garmin_workouts enable row level security;

create policy "Users can view their Garmin workouts"
    on public.garmin_workouts for select to authenticated
    using ((select auth.uid()) = user_id);

create policy "Users can add their Garmin workouts"
    on public.garmin_workouts for insert to authenticated
    with check ((select auth.uid()) = user_id
        and exists (select 1 from public.calendar_sessions s where s.id = session_id and s.user_id = (select auth.uid())));

create policy "Users can update their Garmin workouts"
    on public.garmin_workouts for update to authenticated
    using ((select auth.uid()) = user_id)
    with check ((select auth.uid()) = user_id
        and exists (select 1 from public.calendar_sessions s where s.id = session_id and s.user_id = (select auth.uid())));

create policy "Users can delete their Garmin workouts"
    on public.garmin_workouts for delete to authenticated
    using ((select auth.uid()) = user_id);

revoke all on public.garmin_workouts from anon;
grant select, insert, update, delete on public.garmin_workouts to authenticated;

-- As before, and new steps also record what they were written for. Undo brings back both.
create or replace function public.plan_suggest_session(p_session_id uuid, p_after jsonb, p_reason text, p_evidence text default null)
returns uuid
language plpgsql
set search_path to ''
as $function$
declare
    s public.calendar_sessions%rowtype;
    v_after jsonb := p_after;
    v_next jsonb;
    v_before jsonb := '{"kind": "session"}'::jsonb;
    v_id uuid;
begin
    select * into s from public.calendar_sessions
    where id = p_session_id and (auth.uid() is null or user_id = auth.uid());
    if not found then
        raise exception 'session not found' using errcode = '42501';
    end if;
    if s.status <> 'planned' then
        raise exception 'only a planned session can change, this one is %', s.status;
    end if;
    if jsonb_typeof(p_after) is distinct from 'object'
       or not p_after ?| array['date', 'title', 'mode', 'status', 'details']
       or exists (select 1 from jsonb_object_keys(p_after) k where k not in ('date', 'title', 'mode', 'status', 'details')) then
        raise exception 'a suggestion can set date, title, mode, status or details';
    end if;
    if coalesce(btrim(p_reason), '') = '' then
        raise exception 'a suggestion needs a reason';
    end if;

    if p_after -> 'details' ? 'run_steps' then
        v_next := coalesce(s.details, '{}'::jsonb) || (p_after -> 'details');
        v_after := jsonb_set(p_after, '{details,run_steps_for}', case when jsonb_typeof(v_next -> 'run_steps') = 'array'
            then jsonb_strip_nulls(jsonb_build_object('pace', v_next -> 'pace', 'distance_km', v_next -> 'distance_km', 'duration_minutes', v_next -> 'duration_minutes'))
            else 'null'::jsonb end);
    end if;

    if v_after ? 'date' then v_before := v_before || jsonb_build_object('date', s.session_date); end if;
    if v_after ? 'title' then v_before := v_before || jsonb_build_object('title', s.title); end if;
    if v_after ? 'mode' then v_before := v_before || jsonb_build_object('mode', s.mode); end if;
    if v_after ? 'status' then v_before := v_before || jsonb_build_object('status', s.status); end if;
    if v_after ? 'details' then
        v_before := v_before || jsonb_build_object('details', (
            select coalesce(jsonb_object_agg(k, s.details -> k), '{}'::jsonb) from jsonb_object_keys(v_after -> 'details') k));
    end if;

    insert into public.calendar_session_adjustments (user_id, program_id, session_id, source, before, after, reason, evidence, status)
    values (s.user_id, s.program_id, s.id, 'review', v_before, v_after || '{"kind": "session"}'::jsonb, btrim(p_reason),
            case when p_evidence is null then '{}'::jsonb else jsonb_build_object('summary', p_evidence) end, 'proposed')
    returning id into v_id;
    return v_id;
end;
$function$;
