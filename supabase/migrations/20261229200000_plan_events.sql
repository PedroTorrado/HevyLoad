-- A plan can work towards several events. calendar_programs.event_name and event_date, which held only one, stay for
-- versions of the app that still write them: the events themselves are in calendar_program_events.
create table public.calendar_program_events (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
    program_id uuid not null references public.calendar_programs(id) on delete cascade,
    name text not null check (btrim(name) <> ''),
    event_date date not null,
    location text,
    category text,
    target text, -- in the person's own words: "1:10:00", "Top 10"
    created_at timestamptz not null default now(),
    unique (id, program_id)
);
create index calendar_program_events_program_idx on public.calendar_program_events (program_id, event_date);
create index calendar_program_events_user_idx on public.calendar_program_events (user_id);

alter table public.calendar_program_events enable row level security;
create policy "Users manage own events" on public.calendar_program_events for all to authenticated
    using ((select auth.uid()) = user_id)
    with check ((select auth.uid()) = user_id
        and exists (select 1 from public.calendar_programs p where p.id = program_id and p.user_id = (select auth.uid())));
revoke all on public.calendar_program_events from anon;
grant select, insert, update, delete on public.calendar_program_events to authenticated;

insert into public.calendar_program_events (user_id, program_id, name, event_date)
select user_id, id, btrim(event_name), event_date from public.calendar_programs
where btrim(event_name) <> '' and event_date is not null;

create function public.plan_event_from_program() returns trigger language plpgsql security invoker set search_path = '' as $$
begin
    insert into public.calendar_program_events (user_id, program_id, name, event_date)
    values (new.user_id, new.id, btrim(new.event_name), new.event_date);
    return new;
end;
$$;
create trigger plan_event_from_program after insert on public.calendar_programs
    for each row when (btrim(new.event_name) <> '' and new.event_date is not null) execute function public.plan_event_from_program();

-- A race_time goal belongs to an event of the same plan, and goes away with it.
alter table public.calendar_program_targets
    add column event_id uuid,
    add constraint calendar_program_targets_event_fkey foreign key (event_id, program_id)
        references public.calendar_program_events (id, program_id) on delete cascade,
    drop constraint calendar_program_targets_kind_check,
    add constraint calendar_program_targets_kind_check check (kind in ('lift_rm', 'run_time', 'race_time', 'custom')),
    add constraint calendar_program_targets_race_check check (kind <> 'race_time' or (event_id is not null and unit = 's' and direction = 'decrease'));
create index calendar_program_targets_event_idx on public.calendar_program_targets (event_id, program_id);

/** The session planned for the day of an event. It may be added to the plan long after the event. */
create function public.plan_event_session(p_event_id uuid)
returns uuid language sql stable security invoker set search_path = '' as $$
    select cs.id
    from public.calendar_program_events e
    join public.calendar_sessions cs on cs.program_id = e.program_id and cs.session_date = e.event_date and cs.mode <> 'rest'
    where e.id = p_event_id
    order by strpos(lower(cs.title), lower(e.name)) > 0 desc, cs.protected desc, cs.title
    limit 1;
$$;

/** The seconds a race took: the running time of a run, otherwise from start to finish. Another workout done that day is no result. */
create function public.plan_race_time(p_session_id uuid)
returns numeric language sql stable security invoker set search_path = '' as $$
    select nullif(round(case when bool_and(coalesce(st.distance_km > 0 and st.duration_s > 0, false)) then sum(st.duration_s)
                             else extract(epoch from w.end_time - w.start_time) end), 0)
    from public.calendar_sessions cs
    join public.workouts w on w.id = cs.workout_id
    left join public.sets st on st.workout_id = w.id
    where cs.id = p_session_id and cs.status in ('completed', 'partial')
    group by w.id;
$$;

/** "Sub 1:10:00" is 4200 and "52:00" is 3120. Null for a target that isn't a time. */
create function public.plan_race_seconds(p_text text)
returns numeric language sql immutable set search_path = '' as $$
    select coalesce(m[1], '0')::numeric * 3600 + m[2]::numeric * 60 + m[3]::numeric
    from regexp_match(p_text, '(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)(?!\d)') m where m is not null;
$$;

revoke execute on function public.plan_event_from_program() from public, anon;
revoke execute on function public.plan_event_session(uuid) from public, anon;
revoke execute on function public.plan_race_time(uuid) from public, anon;
revoke execute on function public.plan_race_seconds(text) from public, anon;
grant execute on function public.plan_event_session(uuid) to authenticated;
grant execute on function public.plan_race_time(uuid) to authenticated;
grant execute on function public.plan_race_seconds(text) to authenticated;

do $patch$
declare
    v_race constant text := $n$case when KIND = 'race_time' then public.plan_race_time(coalesce(ROW.session_id, public.plan_event_session(ROW.event_id))) else $n$;
    v_changes constant text[][] := array[
        ['plan_evaluate_targets(uuid, text)',
         $o$v_cur := public.plan_target_current(p_user_id, t.kind, t.exercise_name, t.reps, t.distance_km, now(), t.program_start::timestamp at time zone v_tz);$o$,
         'v_cur := ' || replace(replace(v_race, 'KIND', 't.kind'), 'ROW', 't')
            || $n$public.plan_target_current(p_user_id, t.kind, t.exercise_name, t.reps, t.distance_km, now(), t.program_start::timestamp at time zone v_tz) end;$n$],
        -- A race has one result and no starting value.
        ['plan_evaluate_targets(uuid, text)',
         $o$if t.baseline_value is null and v_cur is not null then$o$,
         $n$if t.baseline_value is null and v_cur is not null and t.kind <> 'race_time' then$n$],
        ['plan_progress(uuid, text)',
         $o$select public.plan_target_current(tg.user_id, tg.kind, tg.exercise_name, tg.reps, tg.distance_km, now(), p.start_date::timestamp at time zone v_tz) as cur$o$,
         'select ' || replace(replace(v_race, 'KIND', 'tg.kind'), 'ROW', 'tg')
            || $n$public.plan_target_current(tg.user_id, tg.kind, tg.exercise_name, tg.reps, tg.distance_km, now(), p.start_date::timestamp at time zone v_tz) end as cur$n$],
        ['plan_progress(uuid, text)',
         $o$left join public.calendar_sessions s on s.id = tg.session_id$o$,
         $n$left join public.calendar_program_events pe on pe.id = tg.event_id
        left join public.calendar_sessions s on s.id = coalesce(tg.session_id, public.plan_event_session(tg.event_id))$n$],
        ['plan_progress(uuid, text)',
         $o$'target_date', tg.target_date, 'baseline'$o$,
         $n$'target_date', coalesce(pe.event_date, tg.target_date), 'event_id', tg.event_id, 'baseline'$n$],
        ['plan_progress(uuid, text)',
         $o$    v_end date;$o$,
         $n$    v_end date;
    v_events jsonb;$n$],
        -- The next event first. Events in the past come last, the latest of them first.
        ['plan_progress(uuid, text)',
         $o$    v_end := p.start_date + p.duration_weeks * 7 - 1;$o$,
         $n$    v_end := p.start_date + p.duration_weeks * 7 - 1;

    select coalesce(jsonb_agg(jsonb_build_object(
               'id', e.id, 'name', e.name, 'date', e.event_date, 'days_to_event', e.event_date - v_today,
               'location', e.location, 'category', e.category, 'target', e.target)
               order by e.event_date < v_today, abs(e.event_date - v_today), e.name), '[]'::jsonb) into v_events
    from public.calendar_program_events e where e.program_id = p.id;$n$],
        ['plan_progress(uuid, text)',
         $o$'event_name', coalesce(p.event_name, p.name), 'event_date', coalesce(p.event_date, v_end),$o$,
         $n$'events', v_events,
        'event_name', coalesce(v_events -> 0 ->> 'name', p.name), 'event_date', coalesce((v_events -> 0 ->> 'date')::date, v_end),$n$],
        ['plan_progress(uuid, text)',
         $o$'days_to_event', coalesce(p.event_date, v_end) - v_today,$o$,
         $n$'days_to_event', coalesce((v_events -> 0 ->> 'date')::date, v_end) - v_today,$n$],
        -- An event with a time as its target gives a goal, unless its session already gave one.
        ['plan_derive_targets(uuid, text)',
         $o$    return v_count;$o$,
         $n$    for r in
        select e.id, e.name, e.event_date, public.plan_event_session(e.id) as session_id, public.plan_race_seconds(e.target) as seconds
        from public.calendar_program_events e where e.program_id = p.id
    loop
        continue when r.seconds is null
            or exists (select 1 from public.calendar_program_targets tg where tg.program_id = p.id and tg.session_id = r.session_id);
        insert into public.calendar_program_targets
            (user_id, program_id, kind, label, target_value, unit, direction, target_date, session_id, event_id, source)
        values (p.user_id, p.id, 'race_time', r.name, r.seconds, 's', 'decrease', r.event_date, r.session_id, r.id, 'plan');
        v_count := v_count + 1;
    end loop;
    return v_count;$n$]];
    v_def text;
    i int;
begin
    for i in 1..array_length(v_changes, 1) loop
        v_def := pg_get_functiondef(('public.' || v_changes[i][1])::regprocedure);
        if (length(v_def) - length(replace(v_def, v_changes[i][2], ''))) <> length(v_changes[i][2]) then
            raise exception '% does not have the expected shape (change %)', v_changes[i][1], i;
        end if;
        execute replace(v_def, v_changes[i][2], v_changes[i][3]);
    end loop;
end
$patch$;
