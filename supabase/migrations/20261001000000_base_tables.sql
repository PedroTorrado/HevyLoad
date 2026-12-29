-- The tables HevyLoad started with. They were first made by hand, so an existing HevyLoad database already has them:
-- run this only on a new one. Later migrations add the rest.

create table public.profiles (
    id uuid primary key references auth.users (id) on delete cascade,
    full_name text,
    avatar_url text,
    language text default 'en',
    date_of_birth text,
    updated_at timestamptz default now(),
    bodyweight numeric,
    gender text default 'other',
    featured_exercise_ids uuid[] not null default '{}'
);

create table public.workouts (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users (id) on delete cascade,
    hevy_workout_id text,
    title text,
    start_time timestamptz not null,
    end_time timestamptz,
    description text,
    created_at timestamptz default now()
);
create index workouts_user_start_time_idx on public.workouts (user_id, start_time desc);

create table public.exercises (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users (id) on delete cascade,
    name text not null,
    muscle_group text,
    created_at timestamptz default now(),
    unique (user_id, name)
);

create table public.sets (
    id uuid primary key default gen_random_uuid(),
    workout_id uuid not null references public.workouts (id) on delete cascade,
    exercise_id uuid not null references public.exercises (id) on delete cascade,
    user_id uuid not null references auth.users (id) on delete cascade,
    weight_kg double precision,
    reps integer,
    distance_km double precision,
    duration_s integer,
    rpe double precision constraint sets_rpe_range check (rpe between 0 and 10),
    set_order integer,
    set_type text,
    created_at timestamptz default now()
);
create index sets_workout_id_idx on public.sets (workout_id);
create index sets_exercise_id_idx on public.sets (exercise_id);

alter table public.profiles enable row level security;
alter table public.workouts enable row level security;
alter table public.exercises enable row level security;
alter table public.sets enable row level security;
create policy "Users can manage own profile" on public.profiles using ((select auth.uid()) = id);
create policy "Users can manage own workouts" on public.workouts using ((select auth.uid()) = user_id);
create policy "Users can manage own exercises" on public.exercises using ((select auth.uid()) = user_id);
create policy "Users can manage own sets" on public.sets using ((select auth.uid()) = user_id);

/** Every account gets a profile. */
create function public.handle_new_user() returns trigger language plpgsql security definer set search_path = '' as $$
begin
    insert into public.profiles (id, full_name, date_of_birth)
    values (new.id, new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'date_of_birth');
    return new;
end;
$$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- Profile photos: anyone with the address can see one, and each person can only change their own.
insert into storage.buckets (id, name, public) values ('avatars', 'avatars', true);
create policy "Avatar images are publicly accessible" on storage.objects for select using (bucket_id = 'avatars');
create policy "Users can upload their own avatar" on storage.objects for insert
    with check (bucket_id = 'avatars' and (select auth.uid())::text = (storage.foldername(name))[1]);
create policy "Users can update their own avatar" on storage.objects for update
    using (bucket_id = 'avatars' and (select auth.uid())::text = (storage.foldername(name))[1]);
create policy "Users can delete their own avatar" on storage.objects for delete
    using (bucket_id = 'avatars' and (select auth.uid())::text = (storage.foldername(name))[1]);
