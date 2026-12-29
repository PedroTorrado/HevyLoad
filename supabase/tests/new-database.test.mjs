// Someone who sets HevyLoad up from nothing gets a database that works, and only their own data.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { readEvents } from "../../lib/plan-events.ts";
import { PLAN_REQUEST } from "../../lib/plan-request.ts";
import { newDatabase } from "./new-database.mjs";

let db, first, second;
const rows = async (sql, values) => (await db.query(sql, values)).rows;
/** Runs one statement the way the app does: signed in as `user`, or not signed in. */
async function as(user, sql, values) {
    await db.exec(`set role ${user ? "authenticated" : "anon"}; set app.uid = '${user ?? ""}'`);
    try { return await rows(sql, values); } finally { await db.exec("reset role; reset app.uid"); }
}
const addUser = async (email, name) => (await rows("insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id", [email, name ? { full_name: name } : null]))[0].id;

before(async () => {
    db = await newDatabase();
    first = await addUser("first@example.com"); // made in Supabase, so without a name
    second = await addUser("second@example.com", "Second Person");
});
after(() => db?.close());

test("every account has a profile, and only the first one can invite", async () => {
    assert.deepEqual(await rows("select id, full_name, language from profiles order by full_name nulls first"),
        [{ id: first, full_name: null, language: "en" }, { id: second, full_name: "Second Person", language: "en" }]);
    assert.deepEqual(await rows("select user_id from app_owners"), [{ user_id: first }]);
    assert.match((await as(first, "select invite_create('A friend') as code"))[0].code, /^[0-9a-f]{40}$/);
    await assert.rejects(as(second, "select invite_create('A friend')"), /row-level security/);
});

test("each person reads and writes their own training, and nobody else's", async () => {
    const [exercise] = await as(first, "insert into exercises (user_id, name) values ($1, 'Squat') returning id", [first]);
    const [workout] = await as(first, "insert into workouts (user_id, title, start_time) values ($1, 'Legs', now()) returning id", [first]);
    await as(first, "insert into sets (user_id, workout_id, exercise_id, weight_kg, reps) values ($1, $2, $3, 100, 5)", [first, workout.id, exercise.id]);
    const count = "select (select count(*) from workouts)::int + (select count(*) from exercises)::int + (select count(*) from sets)::int as n";
    assert.equal((await as(first, count))[0].n, 3);
    assert.equal((await as(second, count))[0].n, 0);
    await assert.rejects(as(second, "insert into workouts (user_id, title, start_time) values ($1, 'Not mine', now())", [first]), /row-level security/);
    await as(second, "delete from workouts");
    assert.equal((await as(first, count))[0].n, 3);
});

test("a workout from Hevy completes the planned session", async () => {
    const [plan] = await as(first, `insert into calendar_programs (user_id, name, mode, start_date, duration_weeks, source_prompt, definition)
        values ($1, 'Plan', 'combined', '2026-12-28', 4, '', '{}') returning id`, [first]);
    const [session] = await as(first, `insert into calendar_sessions (user_id, program_id, session_date, mode, title, details)
        values ($1, $2, '2026-12-28', 'weight_training', 'Upper', '{"exercises":[{"name":"Bench Press (Barbell)","sets":2,"reps":"5","load":"60 kg"}]}') returning id`, [first, plan.id]);
    const sets = [0, 1].map((index) => ({ index, type: "normal", weight_kg: 60, reps: 5 }));
    await as(first, "select hevy_sync_upsert_workout($1, $2)", [first, {
        id: "hevy-1", title: "Upper", updated_at: "2026-12-28T11:00:00Z", start_time: "2026-12-28T10:00:00Z", end_time: "2026-12-28T10:40:00Z",
        exercises: [{ index: 0, title: "Bench Press (Barbell)", sets }],
    }]);
    await as(first, "select plan_process_workouts($1, 'Europe/Lisbon')", [first]);
    assert.equal((await as(first, "select status from calendar_sessions where id = $1", [session.id]))[0].status, "completed");
    await as(first, "select plan_progress($1, 'Europe/Lisbon')", [first]);
    await as(first, "select garmin_save($1, '[]')", [JSON.stringify([{ day: "2026-12-28", sleep_seconds: 28000, resting_hr: 50 }])]);
    assert.equal((await as(first, "select resting_hr from daily_health"))[0].resting_hr, 50);
});

test("every table has access rules, and nobody reads one without signing in", async () => {
    const tables = await rows("select relname as name, relrowsecurity as rules from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'");
    assert.ok(tables.length >= 18);
    for (const { name, rules } of tables) {
        assert.ok(rules, `${name} has no access rules`);
        await assert.rejects(as(null, `select 1 from ${name}`), /permission denied/, name);
        await as(first, `select ${name === "invites" ? "id" : "*"} from ${name}`);
    }
    // Written as "(select auth.uid())", so that it is worked out once and not for every row.
    assert.deepEqual(await rows(`select tablename, policyname from pg_policies where schemaname = 'public'
        and regexp_replace(coalesce(qual, '') || coalesce(with_check, ''), 'SELECT auth\\.uid\\(\\)', '', 'g') like '%auth.uid()%'`), []);
});

test("the plan the app asks Claude for gives goals to work towards", async () => {
    const plan = JSON.parse(PLAN_REQUEST.slice(PLAN_REQUEST.indexOf("\n{\n"), PLAN_REQUEST.lastIndexOf("\n}\n") + 2));
    const [program] = await as(first, `insert into calendar_programs (user_id, name, mode, start_date, duration_weeks, source_prompt, definition)
        values ($1, $2, $3, $4, $5, '', $6) returning id`, [first, plan.name, plan.mode, plan.start_date, plan.duration_weeks, JSON.stringify(plan)]);
    for (const event of readEvents(plan)) await as(first, "insert into calendar_program_events (program_id, name, event_date, location, category) values ($1, $2, $3, $4, $5)", [program.id, event.name, event.date, event.location, event.category]);
    for (const { date, mode, title, details } of plan.sessions) {
        await as(first, "insert into calendar_sessions (user_id, program_id, session_date, mode, title, details) values ($1, $2, $3, $4, $5, $6)", [first, program.id, date, mode, title, JSON.stringify(details)]);
    }
    await as(first, "select plan_derive_targets($1, 'Europe/Lisbon')", [program.id]);
    const [{ progress }] = await as(first, "select plan_progress($1, 'Europe/Lisbon') as progress", [program.id]);
    assert.equal(progress.event_name, "City 10 km");
    assert.deepEqual(progress.targets.map(({ label, target }) => [label, Number(target)]).sort(), [["10 km", 3120], ["Squat (Barbell) 3RM", 100]]);
});
