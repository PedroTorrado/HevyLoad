// Fetches recent runs for everyone who connected Garmin and saves each person's to their own account.
//   node scripts/garmin/sync.js [--days 14]           needs HEVYLOAD_SYNC_KEY_FILE; the server runs this every day
//   node scripts/garmin/sync.js --print [--days 14]   prints the first listed account's runs as JSON and saves none
const { spawn } = require("child_process"), fs = require("fs");
const store = require("./store");

const at = process.argv.indexOf("--days");
const days = at > 0 ? Number(process.argv[at + 1]) : 14;
const print = process.argv.includes("--print");
const pauseMs = Number(process.env.HEVYLOAD_SYNC_PAUSE_MS ?? 20000);
if (!Number.isInteger(days) || days < 1 || days > 90) throw new Error("--days must be from 1 to 90");

/** Asks garmin.py for one person's runs. */
function fetchRuns(token) {
    return new Promise((resolve) => {
        const child = spawn(store.python, [store.script, "runs"], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"], env: { ...process.env, PYTHONUTF8: "1" }, timeout: 5 * 60 * 1000 });
        let text = "";
        child.stdin.on("error", () => {});
        child.stdout.setEncoding("utf8").on("data", (chunk) => { text += chunk; });
        const end = () => {
            const line = text.trim().split("\n").pop();
            try { resolve(JSON.parse(line)); } catch { resolve({ status: "error", reason: "failed" }); }
        };
        child.on("error", end).on("close", end);
        child.stdin.end(JSON.stringify({ token, days }) + "\n");
    });
}

async function saveRuns(user, runs) {
    const response = await fetch(`${store.settings.EXPO_PUBLIC_SUPABASE_URL}/rest/v1/rpc/garmin_import_runs`, {
        method: "POST",
        headers: { apikey: store.settings.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY, "Content-Type": "application/json" },
        body: JSON.stringify({ p_key: fs.readFileSync(process.env.HEVYLOAD_SYNC_KEY_FILE, "utf8").trim(), p_user: user, p_runs: runs }),
        signal: AbortSignal.timeout(60000),
    });
    if (!response.ok) throw new Error(`the database answered ${response.status}`);
    return response.json();
}

/** Returns that person's runs, after keeping the token Garmin may have renewed. */
async function runsOf(user) {
    const saved = store.load(user);
    if (!saved) return null;
    const result = await fetchRuns(saved.token);
    // They may have disconnected or signed in again while this ran, so only replace the token it started from.
    if (store.load(user)?.token === saved.token) {
        store.save(user, { token: result.token ?? saved.token, renew: result.status === "ok" ? false : saved.renew || result.reason === "renew" });
    }
    if (result.status !== "ok") throw new Error({ renew: "Garmin wants a new sign-in", wait: "Garmin is limiting requests" }[result.reason] ?? "Garmin couldn't be read");
    return result.runs;
}

async function main() {
    if (print) {
        const [user] = store.accounts();
        const runs = user ? await runsOf(user) : null;
        if (!runs) throw new Error("Garmin isn't connected. Sign in from the app: Profile, then Garmin");
        return console.log(JSON.stringify(runs));
    }
    if (!process.env.HEVYLOAD_SYNC_KEY_FILE) throw new Error("HEVYLOAD_SYNC_KEY_FILE is not set");
    let asked = false;
    for (const user of store.accounts()) {
        const name = user.slice(0, 8);
        try {
            if (!store.load(user)) continue;
            if (asked) await new Promise((resolve) => setTimeout(resolve, pauseMs)); // Spread out, so Garmin sees no burst.
            asked = true;
            const runs = await runsOf(user);
            console.log(`${name}: ${runs?.length ? await saveRuns(user, runs) : 0} new of ${runs?.length ?? 0} runs`);
        } catch (error) { // One person's trouble mustn't stop the others.
            console.error(`${name}: ${error.message}`);
            process.exitCode = 1;
        }
    }
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
