// Sends one planned run to that person's Garmin calendar. They have seen it and said yes: `confirm` is the fingerprint of what they saw.
const { inTurn, run } = require("./read"), store = require("./store");
const shared = import("../../cloudflare/run-steps.mjs");

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const refuse = (reason) => { throw Object.assign(new Error(`not sent: ${reason}`), { reason }); };

/** Reads and writes with the person's own sign-in, so it can only reach their data. */
async function table(bearer, path, options = {}) {
    const response = await fetch(`${store.settings.EXPO_PUBLIC_SUPABASE_URL}/rest/v1/${path}`, {
        ...options, signal: AbortSignal.timeout(15000),
        headers: { Authorization: bearer, apikey: store.settings.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY, "Content-Type": "application/json", ...options.headers },
    });
    if (!response.ok) throw new Error(`${path.split("?")[0]} answered ${response.status}`);
    return options.method ? null : response.json();
}

async function send(user, bearer, id, confirm) {
    const steps = await shared;
    const [session] = await table(bearer, `calendar_sessions?select=title,session_date,mode,status,details&id=eq.${id}`);
    if (!session) refuse("session");
    const problem = steps.sendProblem(session);
    if (problem) refuse(problem);
    const fingerprint = steps.fingerprint(session);
    if (confirm !== fingerprint) refuse("changed");

    const [old] = await table(bearer, `garmin_workouts?select=garmin_workout_id&session_id=eq.${id}`);
    // The new one goes in first and the old one out last, so a failure never leaves the day empty.
    const made = await run(user, "push", { workout: steps.toGarminWorkout(session), date: session.session_date });
    if (!made) return { status: "disconnected" };
    try {
        await table(bearer, "garmin_workouts?on_conflict=session_id", {
            method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
            body: JSON.stringify({ session_id: id, user_id: user, garmin_workout_id: made.workout_id, scheduled_for: session.session_date, fingerprint, sent_at: new Date().toISOString() }),
        });
    } catch (error) { // Without a record it could never be replaced, so take it back.
        await run(user, "remove", { workout_id: made.workout_id }).catch(() => console.error("garmin send: a workout was left behind"));
        throw error;
    }
    const left = old ? await run(user, "remove", { workout_id: old.garmin_workout_id }).then(() => false, () => true) : false;
    return { status: "sent", date: session.session_date, replaced: Boolean(old), ...(left && { old_left: true }) };
}

module.exports = async function sendWorkout(user, bearer, { session_id: id, confirm } = {}) {
    try {
        if (typeof id !== "string" || !UUID.test(id) || typeof confirm !== "string") refuse("session");
        return await inTurn(user, () => send(user, bearer, id, confirm));
    } catch (error) {
        if (!error.reason) console.error("garmin send:", error.message); // our own messages, which hold nothing private
        return { status: "error", reason: error.reason ?? "failed" };
    }
};
