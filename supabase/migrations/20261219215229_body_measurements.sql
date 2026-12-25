-- Body measurements imported from Hevy's measurement export (one row per user per day).
create table if not exists public.body_measurements (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    measured_on date not null,
    weight_kg numeric(6, 2),
    fat_percent numeric(5, 2),
    neck_cm numeric(6, 2),
    shoulder_cm numeric(6, 2),
    chest_cm numeric(6, 2),
    left_bicep_cm numeric(6, 2),
    right_bicep_cm numeric(6, 2),
    left_forearm_cm numeric(6, 2),
    right_forearm_cm numeric(6, 2),
    abdomen_cm numeric(6, 2),
    waist_cm numeric(6, 2),
    hips_cm numeric(6, 2),
    left_thigh_cm numeric(6, 2),
    right_thigh_cm numeric(6, 2),
    left_calf_cm numeric(6, 2),
    right_calf_cm numeric(6, 2),
    created_at timestamptz not null default now(),
    constraint body_measurements_user_day_key unique (user_id, measured_on)
);

alter table public.body_measurements enable row level security;

create policy "Users can view their body measurements"
    on public.body_measurements for select
    using ((select auth.uid()) = user_id);

create policy "Users can add their body measurements"
    on public.body_measurements for insert
    with check ((select auth.uid()) = user_id);

create policy "Users can update their body measurements"
    on public.body_measurements for update
    using ((select auth.uid()) = user_id)
    with check ((select auth.uid()) = user_id);

create policy "Users can delete their body measurements"
    on public.body_measurements for delete
    using ((select auth.uid()) = user_id);