-- Lets a signed-in person save their own Hevy workouts, which is how the Claude connector (cloudflare/mcp.js) does it.
-- The function runs with the caller's rights and refuses any other person's id, so the row level security rules still apply.
grant execute on function public.hevy_sync_upsert_workout(uuid, jsonb) to authenticated;
