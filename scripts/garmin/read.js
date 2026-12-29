// Runs garmin.py with the login token store.js keeps, to read from Garmin or to add and delete a workout.
const { spawn } = require("child_process");
const store = require("./store");

const turns = new Map(); // The last job of each account.

/** One job at a time for each person: Garmin replaces the token as it is used, so two at once could lose the newest one. */
function inTurn(user, job) {
    const mine = (turns.get(user) ?? Promise.resolve()).then(job);
    const settled = mine.catch(() => {}).then(() => { if (turns.get(user) === settled) turns.delete(user); });
    turns.set(user, settled);
    return mine;
}

function ask(command, values) {
    return new Promise((resolve) => {
        const child = spawn(store.python, [store.script, command], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"], env: { ...process.env, PYTHONUTF8: "1" }, timeout: 80 * 1000 });
        let text = "";
        child.stdin.on("error", () => {});
        child.stdout.setEncoding("utf8").on("data", (chunk) => { text += chunk; });
        const end = () => {
            const line = text.trim().split("\n").pop();
            try { resolve(JSON.parse(line)); } catch { resolve({ status: "error", reason: "failed" }); }
        };
        child.on("error", end).on("close", end);
        child.stdin.end(JSON.stringify(values) + "\n");
    });
}

/** garmin.py's answer, or null when they aren't connected. Errors carry a `reason`: "renew", "wait" or "failed". */
async function run(user, command, values) {
    const saved = store.load(user);
    if (!saved) return null;
    const { token, ...result } = await ask(command, { ...values, token: saved.token });
    // They may have disconnected or signed in again while this ran, so only replace the token it started from.
    if (store.load(user)?.token === saved.token) {
        store.save(user, { token: token ?? saved.token, renew: result.status === "ok" ? false : saved.renew || result.reason === "renew" });
    }
    if (result.status === "ok") return result;
    const message = { renew: "Garmin wants a new sign-in", wait: "Garmin is limiting requests" }[result.reason] ?? `Garmin couldn't ${command}`;
    throw Object.assign(new Error(message), { reason: result.reason ?? "failed" });
}

/** { runs, days }, or null when they aren't connected. */
module.exports = (user, days) => inTurn(user, () => run(user, "read", { days }));
module.exports.inTurn = inTurn;
module.exports.run = run;
