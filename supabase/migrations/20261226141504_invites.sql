-- Sign-ups stay off. The person who runs HevyLoad makes an invite link, and the "join" function turns it into one account.

create table public.app_owners (
    user_id uuid primary key references auth.users (id) on delete cascade
);
alter table public.app_owners enable row level security;
revoke all on public.app_owners from anon, authenticated;
grant select on public.app_owners to authenticated;
create policy "Owners see that they are one" on public.app_owners for select to authenticated using ((select auth.uid()) = user_id);

-- The first account belongs to the person who set HevyLoad up.
insert into public.app_owners (user_id) select id from auth.users order by created_at limit 1;

create table public.invites (
    id uuid primary key default gen_random_uuid(),
    created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
    name text not null check (char_length(btrim(name)) between 1 and 60),
    code_hash text not null unique, -- the code itself is only in the link
    created_at timestamptz not null default now(),
    expires_at timestamptz not null default now() + interval '7 days',
    used_at timestamptz,
    used_by uuid references auth.users (id) on delete set null
);
create index invites_created_by on public.invites (created_by);
create index invites_used_by on public.invites (used_by);
alter table public.invites enable row level security;
revoke all on public.invites from anon, authenticated;
-- No updates, and no say in the dates: only the "join" function marks an invite as used.
grant select (id, name, created_at, expires_at, used_at), insert (name, code_hash), delete on public.invites to authenticated;
grant select, update on public.invites to service_role;

create policy "Owners see their invites" on public.invites for select to authenticated using ((select auth.uid()) = created_by);
create policy "Owners make invites" on public.invites for insert to authenticated
    with check ((select auth.uid()) = created_by and exists (select 1 from public.app_owners where user_id = (select auth.uid())));
create policy "Owners remove their invites" on public.invites for delete to authenticated using ((select auth.uid()) = created_by);

/** Makes an invite and returns its code, which can't be read again later. */
create function public.invite_create(p_name text) returns text language plpgsql security invoker set search_path = '' as $$
declare
    v_code text := encode(extensions.gen_random_bytes(20), 'hex');
begin
    insert into public.invites (name, code_hash) values (btrim(p_name), encode(extensions.digest(v_code, 'sha256'), 'hex'));
    return v_code;
end;
$$;
revoke execute on function public.invite_create(text) from public, anon;
grant execute on function public.invite_create(text) to authenticated;
