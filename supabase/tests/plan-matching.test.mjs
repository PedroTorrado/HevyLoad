// Runs the real matching SQL in a throwaway database inside Node. It never connects to Supabase.
import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { areStepsOutdated } from "../../cloudflare/run-steps.mjs";

const ME = "00000000-0000-4000-8000-00000000000a", OTHER = "00000000-0000-4000-8000-00000000000b", PLAN = "00000000-0000-4000-8000-0000000000ff";
const migration = (name) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8").replace(/\r/g, "");
/** One function out of a migration that also holds other things. */
const only = (name, fn) => {
    const sql = migration(name), start = sql.indexOf(`create or replace function public.${fn}(`);
    assert.ok(start >= 0, `${fn} is not in ${name}`);
    return sql.slice(start, sql.indexOf("\n$$;", start) + 4);
};
const db = new PGlite();
const rows = async (sql, values) => (await db.query(sql, values)).rows;
let last = 0;
const newId = () => `00000000-0000-4000-9000-${String(++last).padStart(12, "0")}`;

/** A planned session linked to a workout, the way the old matcher left it. Exercises are [name, sets]. */
async function finished(planned, logged, { status = "partial", link = "auto", user = ME } = {}) {
    const session = newId(), workout = newId();
    await db.query("insert into workouts values ($1, $2, 'W', '2026-12-28 07:09+00', '2026-12-28 07:56+00')", [workout, user]);
    for (const [name, sets] of logged) {
        const exercise = newId();
        await db.query("insert into exercises values ($1, $2, $3)", [exercise, user, name]);
        for (let i = 0; i < sets; i++) await db.query("insert into sets (workout_id, exercise_id, weight_kg, reps) values ($1, $2, 50, 5)", [workout, exercise]);
    }
    await db.query(`insert into calendar_sessions (id, user_id, program_id, session_date, mode, title, details, status, workout_id, link_source, completed_at, match_score, adherence)
        values ($1, $2, $3, '2026-12-28', 'weight_training', 'S', $4, $5, $6, $7, '2026-12-28 07:56+00', 0, 0)`,
        [session, user, PLAN, { exercises: planned.map(([name, sets]) => ({ name, sets })) }, status, workout, link]);
    return { session, workout };
}
const score = async (planned, logged) => (await rows("select plan_score_session('weight_training', $1, $2) as s", [
    { exercises: [{ name: planned, sets: 4 }] },
    { exercises: (await rows("select n as name, plan_name_key(n) as key, plan_name_base(n) as base, 4 as working_sets from unnest($1::text[]) n", [[logged].flat()])) },
]))[0].s;
const rematch = async (id) => (await rows("select plan_rematch_session($1, 'Europe/Lisbon') as r", [id]))[0].r;

before(async () => {
    await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth;
        create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid', true), '')::uuid $$;
        grant usage on schema auth, public to authenticated, anon;
        create table workouts (id uuid primary key, user_id uuid, title text, start_time timestamptz, end_time timestamptz);
        create table exercises (id uuid primary key, user_id uuid, name text);
        create table sets (id serial, workout_id uuid, exercise_id uuid, weight_kg numeric, reps integer, distance_km numeric, duration_s numeric, set_type text);
        create table calendar_programs (id uuid primary key, user_id uuid, start_date date, duration_weeks integer, is_archived boolean default false);
        create table calendar_sessions (id uuid primary key, user_id uuid, program_id uuid, session_date date, mode text, title text, details jsonb,
            status text constraint calendar_sessions_status_check check (true), completed_at timestamptz, rules_workout_id uuid, updated_at timestamptz);`);
    await db.exec(migration("20261220003136_plan_matching.sql"));
    await db.exec("alter table calendar_sessions drop constraint calendar_sessions_status_check");
    await db.exec(only("20261220005239_plan_rules_lift_names.sql", "plan_name_key"));
    await db.exec(migration("20261228234500_exercise_aliases.sql"));
    await db.exec(migration("20261229093000_score_runs_by_steps.sql"));
    // The live plan_process_workouts, with empty stand-ins for the plan rules and goals it calls at the end.
    await db.exec(only("20261220004945_plan_rules.sql", "plan_process_workouts"));
    await db.exec(`create function plan_apply_rules(p_user_id uuid, p_timezone text) returns jsonb language plpgsql as $$ begin /* and cs.status in ('completed', 'partial') */ return '[]'::jsonb; end $$;
        create function plan_evaluate_targets(p_user_id uuid, p_timezone text) returns integer language sql as $$ select 0 $$;`);
    const goals = migration("20261220010940_plan_goals.sql");
    await db.exec(goals.slice(goals.indexOf("do $patch$")));
    await db.exec(migration("20261229110000_mixed_sessions_two_workouts.sql"));
    await db.exec(migration("20261229130000_circuit_aliases.sql"));
    await db.query("insert into calendar_programs values ($1, $2, '2026-12-19', 27)", [PLAN, ME]);
    await db.exec(`grant select, update on calendar_sessions to authenticated; grant select on workouts, exercises, sets to authenticated;
        alter table calendar_sessions enable row level security; create policy own on calendar_sessions to authenticated using (user_id = auth.uid());`);
});
after(() => db.close());

test("strict press and overhead press are the same lift, both ways round", async () => {
    for (const [planned, logged] of [
        ["Strict Press (Barbell)", "Overhead Press (Barbell)"],
        ["Overhead Press (Barbell)", "Strict Press (Barbell)"],
        ["Strict Press (Barbell): work up to heavy single", "Overhead Press (Barbell)"],
    ]) {
        const result = await score(planned, logged);
        assert.equal(result.score, 1, planned);
        assert.equal(result.adherence, 1, planned);
        assert.equal(result.actual.exercises[0].performed, logged);
        assert.deepEqual(result.actual.extra_exercises, []);
    }
});

test("push press and push jerk stay separate lifts", async () => {
    for (const [planned, logged] of [
        ["Push Press (Barbell)", "Overhead Press (Barbell)"], ["Overhead Press (Barbell)", "Push Press (Barbell)"],
        ["Strict Press (Barbell)", "Push Press (Barbell)"], ["Push Press", "Strict Press (Barbell)"],
        ["Push Jerk (Barbell)", "Overhead Press (Barbell)"], ["Strict Press (Barbell)", "Push Jerk (Barbell)"],
        ["Push Press (Barbell)", "Push Jerk (Barbell)"],
        ["Push Jerk / Push Press: back-off", "Overhead Press (Barbell)"],
        ["Shoulder to Overhead (push press/jerk): 1RM", "Overhead Press (Barbell)"],
    ]) {
        const result = await score(planned, logged);
        assert.equal(result.score, 0, `${planned} / ${logged}`);
        assert.equal(result.actual.exercises[0].performed, null);
    }
});

test("an alias only replaces a whole name at the start", async () => {
    const alias = async (key) => (await rows("select plan_exercise_alias($1) as a", [key]))[0].a;
    assert.equal(await alias("strict press barbell"), "overhead press barbell");
    for (const key of ["strict pressdown", "seated strict press", "bench press barbell", "push press barbell", ""]) assert.equal(await alias(key), key);
    assert.equal(await alias(null), null);
});

test("the very same name wins over an alias, and other equipment still counts for less", async () => {
    const both = await score("Strict Press (Barbell)", ["Overhead Press (Barbell)", "Strict Press (Barbell)"]);
    assert.equal(both.actual.exercises[0].performed, "Strict Press (Barbell)");
    const equipment = await score("Strict Press (Barbell)", ["Overhead Press (Dumbbell)", "Overhead Press (Barbell)"]);
    assert.equal(equipment.actual.exercises[0].performed, "Overhead Press (Barbell)");
    assert.equal((await score("Strict Press (Barbell)", "Overhead Press (Dumbbell)")).score, 0.75);
    assert.equal((await score("Face Pull (Cable)", "Face Pull")).score, 0.75);
});

test("a re-match completes the session of 28 December and leaves the workout alone", async () => {
    const { session, workout } = await finished(
        [["Bench Press (Barbell)", 4], ["Strict Press (Barbell)", 4], ["Pull Up", 3], ["Lateral Raise (Dumbbell)", 3], ["Face Pull (Cable)", 2]],
        [["Bench Press (Barbell)", 4], ["Overhead Press (Barbell)", 4], ["Pull Up", 3], ["Lateral Raise (Dumbbell)", 3], ["Face Pull", 2]]);
    const saved = () => rows(`select (select jsonb_agg(w order by w.id) from workouts w) as workouts, (select jsonb_agg(e order by e.id) from exercises e) as exercises,
        (select jsonb_agg(s order by s.id) from sets s) as sets`);
    const kept = () => rows("select workout_id, link_source, completed_at, rules_workout_id, details, session_date from calendar_sessions where id = $1", [session]);
    const [savedBefore, keptBefore] = [await saved(), await kept()];

    const result = await rematch(session);
    assert.equal(result.status_before, "partial");
    assert.equal(result.status, "completed");
    const [now] = await rows("select status, adherence::float, match_score::float, workout_id from calendar_sessions where id = $1", [session]);
    assert.deepEqual(now, { status: "completed", adherence: 1, match_score: 1.15, workout_id: workout });
    assert.deepEqual(await saved(), savedBefore);
    assert.deepEqual(await kept(), keptBefore);
    assert.equal((await rematch(session)).status, "completed");
});

test("a re-match can also find less, keeps a link made by hand, and keeps a real swap", async () => {
    const wrong = await finished([["Push Press (Barbell)", 4]], [["Overhead Press (Barbell)", 4]], { status: "completed", link: "manual" });
    assert.equal((await rematch(wrong.session)).status, "partial");
    assert.equal((await rows("select link_source from calendar_sessions where id = $1", [wrong.session]))[0].link_source, "manual");
    const swap = await finished([["Squat (Barbell)", 4]], [["Overhead Press (Barbell)", 4]], { status: "swapped" });
    assert.equal((await rematch(swap.session)).status, "swapped");
    const notSwap = await finished([["Strict Press (Barbell)", 4]], [["Overhead Press (Barbell)", 4]], { status: "swapped" });
    assert.equal((await rematch(notSwap.session)).status, "completed");
});

test("only a finished session with a workout, and only your own", async () => {
    const { session } = await finished([["Pull Up", 3]], [["Pull Up", 3]]);
    await db.query("update calendar_sessions set status = 'planned' where id = $1", [session]);
    await assert.rejects(rematch(session), /only a finished session/);
    await db.query("update calendar_sessions set status = 'completed', workout_id = null where id = $1", [session]);
    await assert.rejects(rematch(session), /only a finished session/);

    const theirs = await finished([["Pull Up", 3]], [["Pull Up", 3]], { user: OTHER }), mine = await finished([["Pull Up", 3]], [["Pull Up", 3]]);
    await db.exec(`set role authenticated; set app.uid = '${ME}'`);
    try {
        await assert.rejects(rematch(theirs.session), /session not found/);
        assert.equal((await rematch(mine.session)).status, "completed");
        await db.exec("reset role; set role anon");
        await assert.rejects(rematch(mine.session), /permission denied/);
    } finally {
        await db.exec("reset role; reset app.uid");
    }
});

const RUN_WALK = [{ type: "repeat", count: 6, steps: [{ type: "run", duration_s: 240, pace_s_per_km: [410, 450] }, { type: "walk", duration_s: 60 }] }];
const FOR_40 = { duration_minutes: 40, run_steps_for: { duration_minutes: 40 } };
/** Scores a run of these minutes and km, with other logged exercises as [name, sets]. */
const scoreRun = async (details, { minutes = 0, km = 0, logged = [], mode = "running" }) => (await rows("select plan_score_session($1, $2, $3) as s", [mode, details, {
    run_km: km, run_seconds: minutes * 60, weighted: logged.length > 0,
    exercises: [
        ...(minutes || km ? [{ name: "Running", key: "running", base: "running", is_run: true, working_sets: 1 }] : []),
        ...(await Promise.all(logged.map(async ([name, sets]) => ({ name, working_sets: sets, ...(await rows("select plan_name_key($1) as key, plan_name_base($1) as base", [name]))[0] })))),
    ],
}]))[0].s;

test("time-based steps: the run is scored against their total time", async () => {
    const details = { ...FOR_40, run_steps: RUN_WALK };
    assert.equal((await scoreRun(details, { minutes: 30.1, km: 3.88 })).adherence, 1);
    assert.equal((await scoreRun(details, { minutes: 15, km: 2 })).adherence, 0.5);
    assert.equal((await scoreRun(details, { minutes: 42, km: 5 })).adherence, 1, "a recorded warm-up costs nothing");
    assert.equal((await scoreRun(details, { minutes: 42, km: 5 })).score, 1);
    assert.equal((await scoreRun({ ...details, distance_km: 8, run_steps_for: { duration_minutes: 40, distance_km: 8 } }, { minutes: 30, km: 4 })).adherence, 1, "the steps go before the planned distance too");
});

test("distance-based steps: the run is scored against their total distance", async () => {
    const run_steps = [{ type: "warmup", distance_m: 1000 }, { type: "repeat", count: 5, steps: [{ type: "run", distance_m: 400 }, { type: "recovery", distance_m: 200 }] }];
    assert.equal((await scoreRun({ ...FOR_40, run_steps }, { minutes: 25, km: 4 })).adherence, 1);
    assert.equal((await scoreRun({ ...FOR_40, run_steps }, { minutes: 60, km: 2 })).adherence, 0.5);
    assert.equal((await scoreRun({ ...FOR_40, run_steps }, { minutes: 50, km: 7 })).adherence, 1);
});

test("steps in both time and distance are compared at the pace that was run", async () => {
    const run_steps = [{ type: "warmup", duration_s: 600 }, { type: "run", distance_m: 5000 }];
    // At 6:00/km the steps take 10 + 30 minutes.
    assert.equal((await scoreRun({ ...FOR_40, run_steps }, { minutes: 40, km: 40 / 6 })).adherence, 1);
    assert.equal((await scoreRun({ ...FOR_40, run_steps }, { minutes: 20, km: 20 / 6 })).adherence, 0.5);
});

test("no steps: scored against the planned distance, then the planned time, as before", async () => {
    assert.equal((await scoreRun({ duration_minutes: 40 }, { minutes: 30.1, km: 3.88 })).adherence, 0.753);
    assert.equal((await scoreRun({ duration_minutes: 40, distance_km: 5 }, { minutes: 40, km: 4 })).adherence, 0.8);
    assert.equal((await scoreRun({ duration_minutes: 40 }, { minutes: 50, km: 7 })).adherence, 1);
    assert.equal((await scoreRun({}, { minutes: 30, km: 4 })).adherence, 0.6);
    for (const run_steps of [null, []]) assert.equal((await scoreRun({ duration_minutes: 40, run_steps }, { minutes: 20, km: 3 })).adherence, 0.5);
    const mixed = { duration_minutes: 40, exercises: [{ name: "Burpee", sets: 4 }] };
    assert.equal((await scoreRun(mixed, { minutes: 40, km: 5 })).adherence, 1);
    assert.equal((await scoreRun(mixed, { mode: "other", minutes: 40, logged: [["Burpee", 2]] })).adherence, 0.5);
});

test("out-of-date steps are ignored, by the same rule as the app", async () => {
    for (const [change, outdated] of [[{}, false], [{ duration_minutes: 45 }, true], [{ pace: "6:00/km" }, true], [{ distance_km: 5 }, true], [{ distance_km: null }, false], [{ run_steps_for: null }, false]]) {
        const details = { ...FOR_40, run_steps: RUN_WALK, ...change };
        assert.equal(areStepsOutdated(details), outdated, JSON.stringify(change));
        assert.equal((await rows("select plan_steps_total($1) is null as ignored", [details]))[0].ignored, outdated, JSON.stringify(change));
    }
    assert.equal((await scoreRun({ ...FOR_40, duration_minutes: 60, run_steps: RUN_WALK }, { minutes: 30, km: 4 })).adherence, 0.5);
});

test("a mixed session: the run by its steps is one half, the other exercises the other half", async () => {
    const details = { ...FOR_40, run_steps: RUN_WALK, exercises: [{ name: "Seated Cable Row - Bar Grip", sets: 4 }, { name: "Burpee Over Bench", sets: 4 }] };
    const row = ["Seated Cable Row - Bar Grip", 4], burpee = ["Burpee Over Bench", 4];
    assert.equal((await scoreRun(details, { minutes: 30, km: 4, logged: [row, burpee] })).adherence, 1);
    assert.equal((await scoreRun(details, { minutes: 30, km: 4, logged: [row] })).adherence, 0.75);
    assert.equal((await scoreRun(details, { minutes: 30, km: 4 })).adherence, 0.5);
    assert.equal((await scoreRun(details, { minutes: 30, km: 4 })).score, 1, "which workout belongs to a run is still decided by the run");
    assert.equal((await scoreRun(details, { minutes: 60, km: 8, logged: [row] })).adherence, 0.75, "extra running doesn't make up for a missed exercise");
    assert.equal((await scoreRun(details, { mode: "other", minutes: 15, km: 2, logged: [row, burpee] })).adherence, 0.75);
    assert.equal((await scoreRun({ ...details, exercises: [{ name: "Run", sets: 1 }] }, { minutes: 30, km: 4 })).adherence, 1, "a planned Run is not counted twice");
});

test("a re-match completes the run of 29 December", async () => {
    const { session, workout } = await finished([], []);
    const exercise = newId();
    await db.query("insert into exercises values ($1, $2, 'Running')", [exercise, ME]);
    await db.query("insert into sets (workout_id, exercise_id, weight_kg, reps, distance_km, duration_s) values ($1, $2, 0, 0, 3.883, 1807)", [workout, exercise]);
    await db.query("update calendar_sessions set mode = 'running', details = $2 where id = $1", [session, { ...FOR_40, exercises: [], run_steps: RUN_WALK }]);
    const result = await rematch(session);
    assert.equal(result.status, "completed");
    assert.equal(result.adherence, 1);
});

/** Saves a workout and matches it to the plan, as a sync does. A run is { minutes, km }, the rest [name, sets]. */
const DAY = "2027-01-14";
async function sync(...workouts) {
    const ids = [];
    for (const { at = `${DAY} 18:00+00`, run, logged = [] } of workouts) {
        const id = newId();
        ids.push(id);
        await db.query("insert into workouts values ($1, $2, 'W', $3, $3::timestamptz + interval '40 minutes')", [id, ME, at]);
        for (const [name, sets] of [...(run ? [["Running", 1]] : []), ...logged]) {
            const exercise = newId(), isRun = name === "Running";
            await db.query("insert into exercises values ($1, $2, $3)", [exercise, ME, name]);
            for (let i = 0; i < sets; i++) await db.query("insert into sets (workout_id, exercise_id, weight_kg, reps, distance_km, duration_s) values ($1, $2, 0, $3, $4, $5)", [id, exercise, isRun ? 0 : 10, isRun ? run.km : null, isRun ? run.minutes * 60 : null]);
        }
    }
    return { ids, result: (await rows("select plan_process_workouts($1, 'Europe/Lisbon') as r", [ME]))[0].r };
}
async function planned(mode, details, date = DAY) {
    const id = newId();
    await db.query("insert into calendar_sessions (id, user_id, program_id, session_date, mode, title, details, status) values ($1, $2, $3, $4, $5, 'P', $6, 'planned')", [id, ME, PLAN, date, mode, details]);
    return id;
}
const stateOf = async (id) => (await rows("select status, adherence::float, match_score::float, workout_id as run, second_workout_id as other from calendar_sessions where id = $1", [id]))[0];
const cleared = (name, work) => test(name, async () => { await db.exec("delete from calendar_sessions; delete from sets; delete from exercises; delete from workouts"); await work(); });
const MIXED = { ...FOR_40, run_steps: RUN_WALK, exercises: [{ name: "Seated Cable Row - Bar Grip", sets: 4 }, { name: "Burpee", sets: 4 }] };
const RUN = { run: { minutes: 30, km: 4 } }, CIRCUIT = { at: `${DAY} 19:00+00`, logged: [["Seated Cable Row - Bar Grip", 4], ["Burpee", 4]] };

cleared("two workouts: run first, circuit later", async () => {
    const id = await planned("running", MIXED);
    const { ids: [run] } = await sync(RUN);
    assert.deepEqual(await stateOf(id), { status: "partial", adherence: 0.5, match_score: 1.2, run, other: null });
    const { ids: [other], result } = await sync(CIRCUIT);
    assert.deepEqual(await stateOf(id), { status: "completed", adherence: 1, match_score: 1.2, run, other });
    assert.deepEqual([result.matched.length, result.matched[0].second_workout, result.unmatched_workouts], [1, true, []]);
    const again = await sync();
    assert.deepEqual([again.result.matched, again.result.refreshed, again.result.unmatched_workouts], [[], 0, []]);
    assert.equal((await rematch(id)).adherence, 1);
});

cleared("two workouts: circuit first, run later, even with a run planned the next day", async () => {
    const id = await planned("running", MIXED), tomorrow = await planned("running", { duration_minutes: 30 }, "2027-01-15");
    const { ids: [other] } = await sync(CIRCUIT);
    assert.deepEqual(await stateOf(id), { status: "partial", adherence: 0.5, match_score: 0.7, run: other, other: null });
    const { ids: [run] } = await sync(RUN);
    assert.deepEqual(await stateOf(id), { status: "completed", adherence: 1, match_score: 1.2, run, other });
    assert.equal((await stateOf(tomorrow)).status, "planned");
});

cleared("two workouts: both at once", async () => {
    const id = await planned("running", MIXED);
    const { ids: [other, run], result } = await sync(CIRCUIT, RUN);
    assert.deepEqual(await stateOf(id), { status: "completed", adherence: 1, match_score: 1.2, run, other });
    assert.deepEqual(result.unmatched_workouts, []);
});

cleared("two workouts: a circuit that was taken for a swap still gets its run", async () => {
    const id = await planned("running", { ...MIXED, exercises: [...MIXED.exercises, { name: "Sled Push", sets: 4 }, { name: "Wall Ball", sets: 4 }] }, DAY);
    // Only past days can be a swap, so the first state is written by hand.
    const { ids: [other] } = await sync({ ...CIRCUIT, logged: [["Burpee", 4]] });
    await db.query("update calendar_sessions set status = 'swapped', workout_id = $2, link_source = 'auto' where id = $1", [id, other]);
    const { ids: [run] } = await sync(RUN);
    assert.deepEqual(await stateOf(id), { status: "partial", adherence: 0.625, match_score: 1.2, run, other });
});

cleared("a second workout is only taken when it belongs", async () => {
    const id = await planned("running", MIXED);
    const { ids: [run] } = await sync(RUN);
    for (const other of [
        { logged: [["Bench Press (Barbell)", 4]] }, // nothing planned
        { run: { minutes: 20, km: 3 } }, // another run
        { ...CIRCUIT, at: "2027-01-15 09:00+00" }, // another day
    ]) {
        const { ids } = await sync(other);
        assert.deepEqual(await stateOf(id), { status: "partial", adherence: 0.5, match_score: 1.2, run, other: null });
        await db.query("delete from sets where workout_id = $1", ids);
        await db.query("delete from workouts where id = $1", ids);
    }
    const strength = await planned("weight_training", { exercises: [{ name: "Seated Cable Row - Bar Grip", sets: 4 }, { name: "Squat (Barbell)", sets: 4 }] });
    const { ids: [lifted] } = await sync({ logged: [["Seated Cable Row - Bar Grip", 4], ["Squat (Barbell)", 4]] });
    assert.equal((await stateOf(id)).other, null);
    assert.equal((await stateOf(strength)).run, lifted);
});

cleared("sessions without steps, or without other exercises, keep one workout", async () => {
    const plain = await planned("running", { duration_minutes: 30, exercises: MIXED.exercises }), stepsOnly = await planned("running", { ...FOR_40, run_steps: RUN_WALK }, "2027-01-20");
    await sync(RUN, CIRCUIT, { ...RUN, at: "2027-01-20 18:00+00" }, { ...CIRCUIT, at: "2027-01-20 19:00+00" });
    for (const id of [plain, stepsOnly]) assert.deepEqual([(await stateOf(id)).status, (await stateOf(id)).adherence, (await stateOf(id)).other], ["completed", 1, null]);
});

cleared("linking by hand takes a workout away from the session that had it as second", async () => {
    const mixed = await planned("running", MIXED), strength = await planned("weight_training", { exercises: [{ name: "Burpee", sets: 4 }, { name: "Pull Up", sets: 4 }, { name: "Dip", sets: 4 }] }, "2027-01-20");
    const { ids: [run, other] } = await sync(RUN, CIRCUIT);
    assert.equal((await stateOf(mixed)).other, other);
    await db.query("select plan_link_workout($1, $2)", [strength, other]);
    assert.equal((await stateOf(strength)).run, other);
    const left = await stateOf(mixed);
    assert.deepEqual([left.status, left.adherence, left.run, left.other], ["partial", 0.5, run, null]);
    await db.query("select plan_link_workout($1, null)", [mixed]);
    assert.deepEqual([(await stateOf(mixed)).status, (await stateOf(mixed)).run], ["planned", null]);
});

cleared("someone signed in can match their own plan", async () => {
    const id = await planned("running", MIXED);
    await db.exec(`grant select on calendar_programs to authenticated; set role authenticated; set app.uid = '${ME}'`);
    try {
        await rows("select plan_process_workouts($1, 'Europe/Lisbon')", [ME]);
        await assert.rejects(rows("select plan_process_workouts($1, 'Europe/Lisbon')", [OTHER]), /not allowed/);
    } finally {
        await db.exec("reset role; reset app.uid");
    }
    assert.equal((await stateOf(id)).status, "planned");
});

const SKI = "Cable 'Ski' Pull (straight-arm pulldown + hinge)", PULLDOWN = "Straight Arm Lat Pulldown (Cable)";
test("the plan's circuit exercises match their names in Hevy, and nothing close to them", async () => {
    for (const [plan, hevy] of [["Burpee Over Bench", "Burpee"], [SKI, PULLDOWN]]) {
        const result = await score(plan, hevy);
        assert.equal(result.adherence, 1, plan);
        assert.equal(result.actual.exercises[0].performed, hevy);
    }
    for (const [plan, hevy] of [["Burpee Over Bench", "Burpee Broad Jump"], ["Burpee Over Bench", "Bench Press (Barbell)"], [SKI, "Lat Pulldown (Cable)"], [SKI, "Ski Erg"], [SKI, "Seated Cable Row - Bar Grip"], ["Lat Pulldown (Cable)", PULLDOWN]]) {
        assert.equal((await score(plan, hevy)).adherence, 0, `${plan} / ${hevy}`);
    }
});

cleared("the session of 31 December is completed by its run and its circuit", async () => {
    const id = await planned("running", { ...MIXED, exercises: [{ name: "Seated Cable Row - Bar Grip", sets: 4 }, { name: "Burpee Over Bench", sets: 3 }, { name: SKI, sets: 4 }] });
    const { ids: [other, run] } = await sync({ ...CIRCUIT, logged: [["Seated Cable Row - Bar Grip", 4], ["Burpee", 3], [PULLDOWN, 4]] }, RUN);
    assert.deepEqual(await stateOf(id), { status: "completed", adherence: 1, match_score: 1.2, run, other });
});
