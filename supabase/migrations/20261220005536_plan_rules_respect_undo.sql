do $patch$
declare
    v_def text := pg_get_functiondef('public.plan_apply_rules(uuid, text)'::regprocedure);
    v_old text := $o$and a.status in ('applied', 'proposed') and (a.evidence ->> 'e1rm')::numeric = v_cur) then$o$;
    v_new text := $n$and (a.evidence ->> 'e1rm')::numeric = v_cur) then$n$;
begin
    if strpos(v_def, v_old) = 0 then
        raise exception 'plan_apply_rules does not contain the expected R1 check';
    end if;
    execute replace(v_def, v_old, v_new);
end
$patch$;