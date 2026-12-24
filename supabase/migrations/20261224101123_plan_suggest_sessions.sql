-- Lets a suggestion change a whole session (move it, swap it, or rewrite its prescription), not only one load,
-- the pace or the notes. Edits look like {"kind":"session","date":..,"title":..,"mode":..,"status":..,"details":{..}};
-- only the keys present change, and "details" replaces only the detail fields it names.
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

    if p_change ->> 'kind' = 'session' then
        update public.calendar_sessions set
            session_date = coalesce((p_change ->> 'date')::date, session_date),
            title = coalesce(p_change ->> 'title', title),
            mode = coalesce(p_change ->> 'mode', mode),
            status = coalesce(p_change ->> 'status', status),
            -- A null detail means "remove it", which is also how undo restores a field that was missing.
            details = case when jsonb_typeof(p_change -> 'details') = 'object'
                           then jsonb_strip_nulls(coalesce(details, '{}'::jsonb) || (p_change -> 'details')) else details end,
            updated_at = now()
        where id = p_session_id;
        return;
    elsif p_change ->> 'kind' = 'load' then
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

-- Records a suggestion for the lifter to accept or decline. It never changes the plan by itself.
-- p_after is the edit without "kind"; the current values are saved as "before" so it can be undone.
create or replace function public.plan_suggest_session(p_session_id uuid, p_after jsonb, p_reason text, p_evidence text default null)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
    s public.calendar_sessions%rowtype;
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

    if p_after ? 'date' then v_before := v_before || jsonb_build_object('date', s.session_date); end if;
    if p_after ? 'title' then v_before := v_before || jsonb_build_object('title', s.title); end if;
    if p_after ? 'mode' then v_before := v_before || jsonb_build_object('mode', s.mode); end if;
    if p_after ? 'status' then v_before := v_before || jsonb_build_object('status', s.status); end if;
    if p_after ? 'details' then
        v_before := v_before || jsonb_build_object('details', (
            select coalesce(jsonb_object_agg(k, s.details -> k), '{}'::jsonb) from jsonb_object_keys(p_after -> 'details') k));
    end if;

    insert into public.calendar_session_adjustments (user_id, program_id, session_id, source, before, after, reason, evidence, status)
    values (s.user_id, s.program_id, s.id, 'review', v_before, p_after || '{"kind": "session"}'::jsonb, btrim(p_reason),
            case when p_evidence is null then '{}'::jsonb else jsonb_build_object('summary', p_evidence) end, 'proposed')
    returning id into v_id;
    return v_id;
end;
$$;

revoke execute on function public.plan_suggest_session(uuid, jsonb, text, text) from public, anon;
grant execute on function public.plan_suggest_session(uuid, jsonb, text, text) to authenticated;
