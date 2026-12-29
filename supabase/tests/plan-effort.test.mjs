// Weights come from the lifter's own sets: the max counts the reps that were possible, and a planned weight is checked against it.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mcp } from "../../cloudflare/mcp.js";
import { shareOfMax } from "../../lib/effort.ts";
import { newDatabase } from "./new-database.mjs";

const BENCH = "Bench Press (Barbell)";
let db, user, bench, session;
const rows = async (sql, values) => (await db.query(sql, values)).rows;
async function as(id, sql, values) {
    await db.exec(`set role authenticated; set app.uid = '${id}'`);
    try { return await rows(sql, values); } finally { await db.exec("reset role; reset app.uid"); }
}
/** Replaces everything that was lifted. Each day is a list of sets, each [kg, reps, rpe, set type]. */
async function lifted(...days) {
    await rows("delete from workouts where user_id = $1", [user]);
    for (const [index, sets] of days.entries()) {
        const [workout] = await rows("insert into workouts (user_id, title, start_time) values ($1, 'Upper', now() - ($2 + 1) * interval '1 day') returning id", [user, index]);
        for (const [kg, reps, rpe = null, kind = "normal"] of sets) {
            await rows("insert into sets (user_id, workout_id, exercise_id, weight_kg, reps, rpe, set_type) values ($1, $2, $3, $4, $5, $6, $7)", [user, workout.id, bench, kg, reps, rpe, kind]);
        }
    }
}
async function max(...days) {
    await lifted(...days);
    const [{ kg }] = await rows("select plan_best_e1rm($1, plan_name_key($2), now() - interval '42 days', now()) as kg", [user, BENCH]);
    return kg === null ? null : Number(kg);
}
const fits = async (...exercises) => (await as(user, "select plan_fit_loads($1) as f", [JSON.stringify(exercises)]))[0].f;
/** Suggests a change the way Claude does, and gives back what Claude reads. */
async function suggest(exercises, more = {}) {
    const env = { SUPABASE_URL: "http://db", SUPABASE_KEY: "key" }, real = globalThis.fetch;
    globalThis.fetch = async (input, options = {}) => {
        const { pathname } = new URL(input), body = options.body && JSON.parse(options.body), json = (value) => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
        if (pathname === "/auth/v1/user") return json({ id: user, aud: "authenticated", role: "authenticated" });
        if (pathname === "/rest/v1/calendar_sessions") return json(await as(user, "select title, session_date::text, status, details from calendar_sessions where id = $1", [session]));
        if (pathname === "/rest/v1/calendar_session_adjustments") return json(await as(user, "select id from calendar_session_adjustments where session_id = $1 and status = 'proposed'", [session]));
        if (pathname === "/rest/v1/rpc/plan_fit_loads") return json(await fits(...body.p_exercises));
        if (pathname === "/rest/v1/rpc/plan_suggest_session") {
            return json((await as(user, "select plan_suggest_session($1, $2, $3, $4) as id", [body.p_session_id, JSON.stringify(body.p_after), body.p_reason, body.p_evidence]))[0].id);
        }
        throw new Error(`unexpected ${pathname}`);
    };
    try {
        const response = await mcp(new Request("https://app.example/mcp", {
            method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: "Bearer token" },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "suggest_session_change", arguments: { session_id: session, reason: "r", change: { details: { exercises } }, ...more } } }),
        }), env);
        const { result } = await response.json();
        return { failed: Boolean(result.isError), text: result.content[0].text };
    } finally {
        globalThis.fetch = real;
        await rows("delete from calendar_session_adjustments where session_id = $1", [session]);
    }
}

before(async () => {
    db = await newDatabase();
    [{ id: user }] = await rows("insert into auth.users (email) values ('lifter@example.com') returning id");
    [{ id: bench }] = await rows("insert into exercises (user_id, name) values ($1, $2) returning id", [user, BENCH]);
    const [plan] = await as(user, `insert into calendar_programs (user_id, name, mode, start_date, duration_weeks, source_prompt, definition)
        values ($1, 'Plan', 'combined', current_date - 7, 8, '', '{}') returning id`, [user]);
    [{ id: session }] = await as(user, `insert into calendar_sessions (user_id, program_id, session_date, mode, title, details)
        values ($1, $2, current_date + 2, 'weight_training', 'Bench', $3) returning id`, [user, plan.id, JSON.stringify({ exercises: [{ name: BENCH, sets: 4, reps: "8", load: "90 kg", rpe: 7 }] })]);
    await as(user, `insert into calendar_program_targets (user_id, program_id, kind, label, exercise_name, reps, unit, direction, target_value, target_date, source)
        values ($1, $2, 'lift_rm', 'Bench Press (Barbell) 1RM', $3, 1, 'kg', 'increase', 105, current_date + 30, 'plan')`, [user, plan.id, BENCH]);
});
after(() => db?.close());

test("the app and the database use the same table", async () => {
    for (let reps = 1; reps <= 12; reps++) for (let rpe = 5; rpe <= 10; rpe += 0.5) {
        const [{ share }] = await rows("select plan_rep_share($1, $2) as share", [reps, rpe]);
        const here = shareOfMax(reps, rpe);
        if (share === null) assert.equal(here, null, `${reps} @ ${rpe}`);
        else assert.ok(Math.abs(Number(share) - here) < 1e-9, `${reps} @ ${rpe}`);
    }
});

test("reps in reserve count as reps that were possible", async () => {
    assert.equal(await max([[100, 1, 10]]), 100);
    assert.equal(await max([[85, 4, 8]]), await max([[85, 6]]));
    assert.equal(await max([[85, 3, 8]]), 98.5);
});

test("the max is the average of the three best days", async () => {
    assert.equal(await max([[100, 1, 10], [60, 8, 6]], [[97, 1, 10]], [[94, 1, 10]], [[80, 1, 10]]), 97);
});

test("sets without an RPE only count when they are the best, and warm-ups never do", async () => {
    assert.equal(await max([[100, 1, 10]], [[72.5, 8]]), 100);
    assert.equal(await max([[100, 1, 10]], [[104, 1]]), 104);
    assert.equal(await max([[200, 1, 8, "warmup"]]), null);
    assert.equal(await max([[70, 10, 6]]), null);
});

test("a planned weight is checked against the reps and the RPE", async () => {
    await lifted([[100, 1, 10]]);
    const lift = { name: `${BENCH}: top triple`, reps: "3", rpe: 8 };
    const [good, heavy, light] = await fits({ ...lift, load: "85 kg" }, { ...lift, load: "95 kg" }, { ...lift, load: "72.5 kg" });
    assert.deepEqual([good.fits, heavy.fits, light.fits], [true, false, false]);
    assert.equal(good.fits_kg, 86.3);
    assert.equal((await fits({ ...lift, load: "80-90 kg" }))[0].fits, true);
    assert.deepEqual(await fits({ ...lift, load: "Heavy" }, { ...lift, load: "60 kg, long pauses" }, { ...lift, load: "85 kg", rpe: undefined }, { name: "Squat (Barbell)", reps: "5", rpe: 8, load: "300 kg" }, { name: "Row (Dumbbell)", reps: "5", rpe: 8, load: "85 kg" }), []);
});

test("Claude is stopped when a weight doesn't fit, unless it was meant", async () => {
    await lifted([[100, 1, 10]]);
    const heavy = [{ name: BENCH, sets: 4, reps: "8", load: "80 kg", rpe: 7 }];
    const refused = await suggest(heavy);
    assert.equal(refused.failed, true);
    assert.match(refused.text, /80 kg.*8 reps at RPE 7.*70\.7 kg.*max of 100 kg/s);
    assert.equal((await suggest(heavy, { keep_loads: true })).failed, false);
    assert.equal((await suggest([{ name: BENCH, sets: 4, reps: "8", load: "70 kg", rpe: 7 }])).failed, false);
    // A lift that stays as it was is not part of the change.
    assert.equal((await suggest([{ name: BENCH, sets: 4, reps: "8", load: "90 kg", rpe: 7 }, { name: "Pull Up", sets: 3, reps: "8" }])).failed, false);
});

test("sets without an RPE don't call a planned weight wrong", async () => {
    await lifted([[60, 8]]);
    assert.deepEqual(await fits({ name: BENCH, reps: "3", rpe: 8, load: "85 kg" }), []);
});

test("a stronger max doesn't move a weight that already counts on it", async () => {
    // The next bench day, planned from a max of 100 kg. Then a new workout says 105 kg.
    const next = async (exercise) => {
        await lifted([[100, 1, 10]]);
        const [day] = await as(user, `insert into calendar_sessions (user_id, program_id, session_date, mode, title, details)
            select $1, program_id, current_date + 1, 'weight_training', 'Next bench', $2 from calendar_sessions where id = $3 returning id`,
            [user, JSON.stringify({ exercises: [{ name: BENCH, sets: 1, ...exercise }] }), session]);
        await lifted([[105, 1, 10]]);
        const [{ id: done }] = await rows("select id from workouts where user_id = $1", [user]);
        const [past] = await as(user, `insert into calendar_sessions (user_id, program_id, session_date, mode, title, details, status, workout_id)
            select $1, program_id, current_date - 1, 'weight_training', 'Bench', '{}', 'completed', $2 from calendar_sessions where id = $3 returning id`, [user, done, session]);
        await as(user, "select plan_apply_rules($1, 'UTC')", [user]);
        const [{ load }] = await rows("select details -> 'exercises' -> 0 ->> 'load' as load from calendar_sessions where id = $1", [day.id]);
        await rows("delete from calendar_sessions where id = any($1)", [[day.id, past.id]]);
        return load;
    };
    // 105 kg gives 98.5 for a single at RPE 8.5: the planned gain has arrived, so 97.5 stays.
    assert.equal(await next({ reps: "1", load: "97.5 kg", rpe: 8.5 }), "97.5 kg");
    // Too light for its RPE, so the new max still raises it.
    assert.equal(await next({ reps: "8", load: "60 kg", rpe: 7 }), "62.5 kg");
    // Without an RPE there is nothing to check against, so it scales as before.
    assert.equal(await next({ reps: "1", load: "97.5 kg" }), "100 kg");
});

test("a strength goal has its lift and the max now", async () => {
    await lifted([[100, 1, 10]]);
    const [{ p }] = await as(user, "select plan_progress(program_id, 'UTC') as p from calendar_sessions where id = $1", [session]);
    const goal = p.targets.find((item) => item.kind === "lift_rm");
    assert.deepEqual([goal.exercise, goal.reps, goal.max_kg, goal.target], [BENCH, 1, 100, 105]);
});
