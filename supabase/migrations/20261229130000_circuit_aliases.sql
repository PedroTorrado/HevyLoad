-- Different names for the same lift. Takes and gives a name as plan_name_key or plan_name_base writes it.
-- To add one, add a row: the other name, then the name to compare with. Only names that mean the same lift belong
-- here: a push press or push jerk uses the legs, so neither is an overhead press. The last two are looser, by choice:
-- they are the names Hevy has for exercises the plan describes more exactly.
create or replace function public.plan_exercise_alias(p_key text)
returns text
language sql
immutable
set search_path = ''
as $$
    select coalesce((
        select a.name || substr(p_key, length(a.alias) + 1)
        from (values
            ('strict press', 'overhead press'),
            ('burpee over bench', 'burpee'),
            ('cable ski pull', 'straight arm lat pulldown')
        ) as a(alias, name)
        where p_key = a.alias or starts_with(p_key, a.alias || ' ')
        order by length(a.alias) desc
        limit 1), p_key);
$$;
