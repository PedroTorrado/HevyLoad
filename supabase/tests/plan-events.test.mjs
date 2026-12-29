// A plan with several events, one or none: the countdowns, the race_time goal, and what Claude gets from get_plan.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { mcp } from "../../cloudflare/mcp.js";
import { readEvents, upcomingEvents } from "../../lib/plan-events.ts";
import { newDatabase } from "./new-database.mjs";

const ZONE = "Europe/Lisbon", MIGRATION = "20261229200000_plan_events.sql";
let db, me, other;
const rows = async (sql, values) => (await db.query(sql, values)).rows;
async function as(user, sql, values) {
    await db.exec(`set role authenticated; set app.uid = '${user}'`);
    try { return await rows(sql, values); } finally { await db.exec("reset role; reset app.uid"); }
}
/** A day counted from today, as the database counts it. */
const day = async (days) => (await rows("select ((now() at time zone $1)::date + $2::int)::text as d", [ZONE, days]))[0].d;
/** A plan of eight weeks that started two weeks ago. Events are [name, days from today, more columns]. */
async function newPlan(events = [], { user = me, name = "Plan" } = {}) {
    const [{ id }] = await as(user, `insert into calendar_programs (user_id, name, mode, start_date, duration_weeks, source_prompt, definition)
        values ($1, $2, 'combined', $3, 8, '', '{}') returning id`, [user, name, await day(-14)]);
    for (const [event, days, more = {}] of events) {
        await as(user, "insert into calendar_program_events (program_id, name, event_date, location, category, target) values ($1, $2, $3, $4, $5, $6)",
            [id, event, await day(days), more.location, more.category, more.target]);
    }
    return id;
}
const progress = async (plan, user = me) => (await as(user, "select plan_progress($1, $2) as p", [plan, ZONE]))[0].p;
const addSession = async (plan, days, title, details = {}) => (await as(me, `insert into calendar_sessions (user_id, program_id, session_date, mode, title, details)
    values ($1, $2, $3, 'other', $4, $5) returning id`, [me, plan, await day(days), title, details]))[0].id;
/** Links a finished workout to a session. */
async function finish(session, days, seconds, status = "completed") {
    const [{ id }] = await as(me, `insert into workouts (user_id, title, start_time, end_time)
        values ($1, 'W', $2::date + interval '10 hours', $2::date + interval '10 hours' + $3 * interval '1 second') returning id`, [me, await day(days), seconds]);
    await as(me, "update calendar_sessions set workout_id = $1, status = $2, link_source = 'manual' where id = $3", [id, status, session]);
    await as(me, "select plan_evaluate_targets($1, $2)", [me, ZONE]);
    return id;
}
/** Calls get_plan the way Claude does. Only the plan given is there to be found. */
async function getPlan(plan) {
    const real = globalThis.fetch;
    globalThis.fetch = async (address, options) => {
        const url = new URL(address), name = url.pathname.split("/").pop();
        if (name === "user") return Response.json({ id: me });
        if (name === "calendar_programs") {
            const columns = url.searchParams.get("select").replace("overview:definition->overview", "definition->'overview' as overview");
            return Response.json(JSON.parse(JSON.stringify(await as(me, `select ${columns.replace("start_date", "start_date::text")} from calendar_programs where id = $1`, [plan]))));
        }
        if (name === "plan_progress") { const { p_program_id: id } = JSON.parse(options.body); return Response.json(await progress(id)); }
        return Response.json([]);
    };
    try {
        const response = await mcp(new Request("https://app.example/mcp", {
            method: "POST", headers: { Authorization: "Bearer test" },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_plan", arguments: { timezone: ZONE } } }),
        }), { SUPABASE_URL: "https://db.example", SUPABASE_KEY: "public" });
        const { result } = await response.json();
        assert.ok(!result.isError, result.content?.[0]?.text);
        return JSON.parse(result.content[0].text);
    } finally { globalThis.fetch = real; }
}

before(async () => {
    db = await newDatabase();
    const add = async (email) => (await rows("insert into auth.users (email) values ($1) returning id", [email]))[0].id;
    me = await add("me@example.com");
    other = await add("other@example.com");
});
after(() => db?.close());

test("several events: the nearest comes first, and past ones last", async () => {
    const plan = await newPlan([["Summer Games", 90, { location: "Arena" }], ["Old Race", -10], ["Mixed Race", 30, { location: "Expo Park", category: "Mixed doubles", target: "Top 10" }]]);
    const result = await progress(plan);
    assert.deepEqual(result.events.map((event) => [event.name, event.days_to_event]), [["Mixed Race", 30], ["Summer Games", 90], ["Old Race", -10]]);
    assert.deepEqual([result.event_name, result.event_date, result.days_to_event], ["Mixed Race", await day(30), 30]);

    const answer = await getPlan(plan);
    assert.deepEqual([answer.plan.event_name, answer.plan.event_date, answer.days_to_event], ["Mixed Race", await day(30), 30]);
    const { id: _, ...first } = answer.events[0];
    assert.deepEqual(first, { name: "Mixed Race", date: await day(30), days_to_event: 30, location: "Expo Park", category: "Mixed doubles", target: "Top 10" });
    assert.equal(answer.events.length, 3);
});

test("one event: get_plan keeps the fields it always had", async () => {
    const plan = await newPlan([["City Race", 20]]), answer = await getPlan(plan);
    assert.deepEqual([answer.plan.event_name, answer.plan.event_date, answer.days_to_event], ["City Race", await day(20), 20]);
    assert.deepEqual(answer.events.map((event) => event.name), ["City Race"]);
});

test("one event that is today still counts as next, and stays after it is over", async () => {
    assert.equal((await progress(await newPlan([["Today Race", 0], ["Later Race", 5]]))).event_name, "Today Race");
    const over = await progress(await newPlan([["City Race", -3]]));
    assert.deepEqual([over.event_name, over.days_to_event], ["City Race", -3]);
});

test("no events: the plan's own name and last day, and an empty list", async () => {
    const plan = await newPlan([], { name: "Winter base" }), result = await progress(plan);
    // Eight weeks from two weeks ago: the last day is 41 days away.
    assert.deepEqual([result.events, result.event_name, result.event_date, result.days_to_event], [[], "Winter base", await day(41), 41]);
    const answer = await getPlan(plan);
    assert.deepEqual([answer.events, answer.plan.name, answer.days_to_event], [[], "Winter base", 41]);
    assert.ok(!("event_name" in answer.plan) && !("event_date" in answer.plan));
});

test("a race_time goal takes its result from the session on the day of the race", async () => {
    const plan = await newPlan([["Mixed Race", -1, { target: "Sub 1:10:00" }], ["Judged Final", 20, { target: "Top 10" }]]);
    await as(me, "select plan_derive_targets($1, $2)", [plan, ZONE]);
    let { targets } = await progress(plan);
    assert.deepEqual(targets.map(({ kind, label, target, status }) => [kind, label, Number(target), status]), [["race_time", "Mixed Race", 4200, "no_data"]]);
    assert.equal(targets[0].checkpoint, null);

    // The session comes later than the goal, and is found by its day.
    const session = await addSession(plan, -1, "Race day");
    await finish(session, -1, 1800, "swapped");
    [targets] = [(await progress(plan)).targets];
    assert.deepEqual([targets[0].checkpoint.session_id, targets[0].status], [session, "no_data"], "another workout that day is not a result");
    await as(me, "update calendar_sessions set workout_id = null, status = 'planned' where id = $1", [session]);

    await finish(session, -1, 4500);
    [targets] = [(await progress(plan)).targets];
    assert.deepEqual([targets[0].current_text, targets[0].status, targets[0].baseline], ["1:15:00", "in_progress", null]);
    assert.equal((await rows("select count(*)::int as n from calendar_session_adjustments where program_id = $1", [plan]))[0].n, 0);

    await finish(session, -1, 4100);
    const done = await progress(plan);
    assert.deepEqual([done.targets[0].current_text, done.targets[0].status], ["1:08:20", "achieved"]);
    assert.ok(done.achievements.some((item) => item.title === "Mixed Race reached"));
});

test("a race that is a run counts its running time, not the pauses", async () => {
    const plan = await newPlan([["Night Run", -2, { target: "52:00" }]]), session = await addSession(plan, -2, "Night Run");
    await as(me, "select plan_derive_targets($1, $2)", [plan, ZONE]);
    const workout = await finish(session, -2, 4000);
    const [exercise] = await as(me, "insert into exercises (user_id, name) values ($1, 'Running') returning id", [me]);
    await as(me, "insert into sets (user_id, workout_id, exercise_id, distance_km, duration_s) values ($1, $2, $3, 10, 3100)", [me, workout, exercise.id]);
    assert.deepEqual((await progress(plan)).targets.map((goal) => [Number(goal.current), goal.status, goal.checkpoint.session_id]), [[3100, "achieved", session]]);
});

test("a race_time goal needs an event of the same plan, and goes away with it", async () => {
    const plan = await newPlan([["City Race", 20, { target: "1:00:00" }]]), elsewhere = await newPlan([["Other Race", 20]]);
    const add = (event) => as(me, `insert into calendar_program_targets (user_id, program_id, kind, label, target_value, unit, direction, target_date, event_id)
        values ($1, $2, 'race_time', 'Race', 3600, 's', 'decrease', $3, $4)`, [me, plan, "2027-01-01", event]);
    await assert.rejects(add(null), /race_check/);
    await assert.rejects(add((await progress(elsewhere)).events[0].id), /event_fkey/);
    await as(me, "select plan_derive_targets($1, $2)", [plan, ZONE]);
    await as(me, "update calendar_program_events set event_date = $1 where program_id = $2", [await day(25), plan]);
    assert.equal((await progress(plan)).targets[0].target_date, await day(25), "the goal moves with its event");
    await as(me, "delete from calendar_program_events where program_id = $1", [plan]);
    assert.deepEqual((await progress(plan)).targets, []);
});

test("nobody reads or adds to someone else's events", async () => {
    const plan = await newPlan([["Private Race", 20]]);
    assert.deepEqual(await as(other, "select * from calendar_program_events where program_id = $1", [plan]), []);
    await assert.rejects(as(other, "insert into calendar_program_events (program_id, name, event_date) values ($1, 'Mine', '2027-01-01')", [plan]), /row-level security/);
});

test("the one event a plan had moves into the list, and a plan without one gets none", async () => {
    const old = await newDatabase(MIGRATION);
    try {
        await old.query("insert into auth.users (id, email) values ($1, 'old@example.com')", [me]);
        for (const [name, event, date] of [["With", "City Race", "2027-06-01"], ["Without", null, null]]) {
            await old.query(`insert into calendar_programs (user_id, name, mode, start_date, duration_weeks, source_prompt, definition, event_name, event_date)
                values ($1, $2, 'combined', '2027-01-04', 12, '', '{}', $3, $4)`, [me, name, event, date]);
        }
        const folder = new URL("../migrations/", import.meta.url);
        for (const file of readdirSync(folder).filter((name) => name >= MIGRATION && name.endsWith(".sql")).sort()) await old.exec(readFileSync(new URL(file, folder), "utf8").replace(/\r/g, ""));
        const found = `select p.name as plan, e.name, e.event_date::text as date from calendar_program_events e join calendar_programs p on p.id = e.program_id order by 1`;
        assert.deepEqual((await old.query(found)).rows, [{ plan: "With", name: "City Race", date: "2027-06-01" }]);
        // A version of the app that still saves one event with the plan.
        await old.query(`insert into calendar_programs (user_id, name, mode, start_date, duration_weeks, source_prompt, definition, event_name, event_date)
            values ($1, 'Older app', 'combined', '2027-01-04', 12, '', '{}', 'Spring Race', '2027-03-01')`, [me]);
        assert.equal((await old.query(found)).rows.length, 2);
    } finally { await old.close(); }
});

test("a plan file can list events, name one, or leave them out", () => {
    const race = { name: " City Race ", date: "2027-03-01", location: "Park", category: "", target: null };
    assert.deepEqual(readEvents({ events: [race, { name: "B", date: "2027-04-01" }] }), [{ name: "City Race", date: "2027-03-01", location: "Park" }, { name: "B", date: "2027-04-01" }]);
    assert.deepEqual(readEvents({ event: { name: "A", date: "2027-03-01" } }), [{ name: "A", date: "2027-03-01" }]);
    assert.deepEqual([readEvents({}), readEvents({ events: [] }), readEvents({ event: null })], [[], [], []]);
    for (const wrong of ["race", [null], [{ name: "", date: "2027-03-01" }], [{ name: "A", date: "2027-02-30" }], [{ name: "A", date: "2027-03-01", target: 60 }]]) assert.equal(readEvents({ events: wrong }), null);
});

test("the Plan screen counts down to what is still to come, nearest first", () => {
    const events = [{ name: "Far", date: "2027-06-26" }, { name: "Gone", date: "2026-12-28" }, { name: "Near", date: "2027-03-26" }, { name: "Now", date: "2026-12-29" }];
    assert.deepEqual(upcomingEvents(events, "2026-12-29").map(({ name, days }) => [name, days]), [["Now", 0], ["Near", 87], ["Far", 179]]);
    assert.deepEqual(upcomingEvents([], "2026-12-29"), []);
});
