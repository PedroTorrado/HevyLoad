// Lets each person connect their own Garmin from the app. Only accounts listed for store.js may use it.
//   GET    /api/garmin        { status: "connected" | "code" | "disconnected", daily }   daily: runs come in by themselves
//   POST   /api/garmin/login  { email, password }   POST /api/garmin/code { code }
//   POST   /api/garmin/sync  { days, timezone }     saves recent runs and daily health to that person's account
//   POST   /api/garmin/workout { session_id, confirm }   puts a planned run in that person's Garmin calendar, see send.js
//   DELETE /api/garmin        forgets that person's login token
// The password is handed to garmin.py through its input, never stored, logged or put on a command line.
const { spawn } = require("child_process"), readline = require("readline");
const readGarmin = require("./read"), sendWorkout = require("./send"), store = require("./store");

const attempts = new Map(); // Sign-ins in progress, by account: Garmin may ask for a code before one finishes.
const updates = new Map(); // Updates in progress, by account.
const daily = process.env.HEVYLOAD_GARMIN_DAILY === "1"; // set where sync.js runs every day

async function whoIs(request) {
    const bearer = request.headers.authorization;
    if (!bearer?.startsWith("Bearer ")) return null;
    const response = await fetch(`${store.settings.EXPO_PUBLIC_SUPABASE_URL}/auth/v1/user`, {
        headers: { Authorization: bearer, apikey: store.settings.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY },
        signal: AbortSignal.timeout(10000),
    });
    const id = response.ok ? (await response.json()).id : null;
    return store.accounts().includes(id) ? id : null;
}

async function readJson(request) {
    let text = "";
    for await (const chunk of request) {
        text += chunk;
        if (text.length > 4096) throw new Error("too long");
    }
    return JSON.parse(text);
}

/** Runs a database function with the person's own sign-in, so it can only reach their data. */
async function database(bearer, name, values) {
    const response = await fetch(`${store.settings.EXPO_PUBLIC_SUPABASE_URL}/rest/v1/rpc/${name}`, {
        method: "POST",
        headers: { Authorization: bearer, apikey: store.settings.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY, "Content-Type": "application/json" },
        body: JSON.stringify(values),
        signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw new Error(`${name} answered ${response.status}`);
    return response.json();
}

async function update(user, bearer, days, zone) {
    try {
        const found = await readGarmin(user, days);
        if (!found) return { status: "disconnected" };
        const saved = await database(bearer, "garmin_save", { p_days: found.days, p_runs: found.runs });
        // A new run can complete a planned session. The runs are safe even if this fails, and the next update tries again.
        const plan = saved.runs_added ? await database(bearer, "plan_process_workouts", { p_user_id: user, p_timezone: zone }).catch(() => null) : null;
        return { status: "updated", ...saved, matched: plan?.matched ?? [], adjustments: plan?.adjustments ?? [] };
    } catch (error) {
        if (!error.reason) console.error("garmin update:", error.message); // our own messages, which hold nothing private
        return { status: "error", reason: error.reason ?? "failed" };
    }
}

function begin(user) {
    const child = spawn(store.python, [store.script, "login"], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"], env: { ...process.env, PYTHONUTF8: "1" } });
    const mine = { child, waitingForCode: false, answer: null };
    const settle = (result) => { mine.answer?.(result); mine.answer = null; };
    const current = () => attempts.get(user) === mine;
    const timer = setTimeout(() => child.kill(), 10 * 60 * 1000);
    child.stdin.on("error", () => {});
    readline.createInterface({ input: child.stdout }).on("line", (line) => {
        let result;
        try { result = JSON.parse(line); } catch { return; /* not one of our messages */ }
        if (!current()) return; // replaced or disconnected in the meantime
        mine.waitingForCode = result.status === "code";
        if (!mine.waitingForCode) attempts.delete(user); // Finished either way, so another try needn't wait for the process to close.
        if (result.status !== "connected") return settle(result);
        try {
            store.save(user, { token: result.token });
            settle({ status: "connected", daily });
        } catch {
            settle({ status: "error", reason: "failed" });
        }
    });
    const end = () => {
        clearTimeout(timer);
        if (current()) attempts.delete(user);
        settle({ status: "error", reason: "failed" });
    };
    child.on("error", end).on("close", end);
    attempts.set(user, mine);
    return mine;
}

const tell = (current, message) => new Promise((resolve) => {
    current.answer = resolve;
    current.child.stdin.write(JSON.stringify(message) + "\n");
});

function cancel(user) {
    attempts.get(user)?.child.kill();
    attempts.delete(user);
}

async function answer(request, user) {
    const route = `${request.method} ${request.url.split("?")[0].replace(/\/$/, "")}`;
    const attempt = attempts.get(user);
    if (route === "GET /api/garmin") {
        if (attempt?.waitingForCode) return [200, { status: "code", daily }];
        const saved = store.load(user);
        if (saved?.renew) return [200, { status: "error", reason: "renew", daily }];
        return [200, { status: saved ? "connected" : "disconnected", daily }];
    }
    if (route === "DELETE /api/garmin") {
        cancel(user);
        store.remove(user);
        return [200, { status: "disconnected", daily }];
    }
    if (route === "POST /api/garmin/sync") {
        let asked;
        try { asked = await readJson(request); } catch { return [400, { status: "error", reason: "failed" }]; }
        const { days, timezone } = asked ?? {};
        if (!Number.isInteger(days) || days < 1 || days > 90 || typeof timezone !== "string" || !/^[\w+/-]{1,60}$/.test(timezone)) return [400, { status: "error", reason: "failed" }];
        // Asking again while one is running waits for that one, so Garmin sees no burst.
        if (!updates.has(user)) updates.set(user, update(user, request.headers.authorization, days, timezone).finally(() => updates.delete(user)));
        return [200, await updates.get(user)];
    }
    if (route === "POST /api/garmin/workout") {
        let asked;
        try { asked = await readJson(request); } catch { return [400, { status: "error", reason: "failed" }]; }
        return [200, await sendWorkout(user, request.headers.authorization, asked ?? {})];
    }
    if (route !== "POST /api/garmin/login" && route !== "POST /api/garmin/code") return [404, { status: "error", reason: "failed" }];
    let body;
    try { body = await readJson(request); } catch { return [400, { status: "error", reason: "failed" }]; }
    if (route === "POST /api/garmin/code") {
        if (!attempt?.waitingForCode) return [409, { status: "error", reason: "expired" }];
        if (typeof body?.code !== "string" || !body.code.trim()) return [400, { status: "error", reason: "code" }];
        attempt.waitingForCode = false;
        return [200, await tell(attempt, { code: body.code.trim() })];
    }
    if (typeof body?.email !== "string" || typeof body?.password !== "string" || !body.email.trim() || !body.password) return [400, { status: "error", reason: "credentials" }];
    if (attempts.has(user) && !attempts.get(user).waitingForCode) return [409, { status: "error", reason: "wait" }];
    cancel(user); // Starting again replaces a sign-in that was still waiting for its code.
    return [200, await tell(begin(user), { email: body.email.trim(), password: body.password })];
}

module.exports = async function garminApi(request, response) {
    let status = 500, body = { status: "error", reason: "failed" };
    try {
        const user = await whoIs(request);
        [status, body] = user ? await answer(request, user) : [403, { status: "error", reason: "forbidden" }];
    } catch { /* keep the plain failure; details could contain what was typed */ }
    response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    response.end(JSON.stringify(body));
};
