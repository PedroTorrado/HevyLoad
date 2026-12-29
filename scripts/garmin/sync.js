// Fetches recent runs for everyone who connected Garmin and saves each person's to their own account.
//   node scripts/garmin/sync.js [--days 14]           needs HEVYLOAD_SYNC_KEY_FILE; the server runs this every day
//   node scripts/garmin/sync.js --print [--days 14]   prints the first listed account's runs as JSON and saves none
const fs = require("fs");
const readGarmin = require("./read"), store = require("./store");

const at = process.argv.indexOf("--days");
const days = at > 0 ? Number(process.argv[at + 1]) : 14;
const print = process.argv.includes("--print");
const pauseMs = Number(process.env.HEVYLOAD_SYNC_PAUSE_MS ?? 20000);
if (!Number.isInteger(days) || days < 1 || days > 90) throw new Error("--days must be from 1 to 90");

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

async function main() {
    if (print) {
        const [user] = store.accounts();
        const found = user ? await readGarmin(user, days) : null;
        if (!found) throw new Error("Garmin isn't connected. Sign in from the app: Profile, then Garmin");
        return console.log(JSON.stringify(found.runs));
    }
    if (!process.env.HEVYLOAD_SYNC_KEY_FILE) throw new Error("HEVYLOAD_SYNC_KEY_FILE is not set");
    let asked = false;
    for (const user of store.accounts()) {
        const name = user.slice(0, 8);
        try {
            if (!store.load(user)) continue;
            if (asked) await new Promise((resolve) => setTimeout(resolve, pauseMs)); // Spread out, so Garmin sees no burst.
            asked = true;
            const runs = (await readGarmin(user, days))?.runs;
            console.log(`${name}: ${runs?.length ? await saveRuns(user, runs) : 0} new of ${runs?.length ?? 0} runs`);
        } catch (error) { // One person's trouble mustn't stop the others.
            console.error(`${name}: ${error.message}`);
            process.exitCode = 1;
        }
    }
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
