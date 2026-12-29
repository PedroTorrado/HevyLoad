// Says what is still missing before HevyLoad can run here. Run it with: npm run check
const fs = require("fs"), path = require("path");

const root = path.resolve(__dirname, "..");
const say = (ok, text, help) => {
    console.log(`${ok ? "OK     " : "MISSING"} ${text}${ok || !help ? "" : `\n        ${help}`}`);
    if (!ok) process.exitCode = 1;
    return ok;
};

async function main() {
    const [major, minor] = process.versions.node.split(".").map(Number);
    say(major > 22 || (major === 22 && minor >= 18), `Node.js 22.18 or newer (this is ${process.versions.node})`, "Install the LTS version from https://nodejs.org");
    say(fs.existsSync(path.join(root, "node_modules/expo")), "The project's packages", "Run: npm ci");

    const file = path.join(root, ".env");
    if (!say(fs.existsSync(file), "The .env file", "Copy .env.example to .env")) return;
    const { settings } = require("./garmin/store");
    const url = settings.EXPO_PUBLIC_SUPABASE_URL ?? "", key = settings.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
    const filled = say(/^https?:\/\//.test(url) && !url.includes("your-project-id"), "The Supabase address in .env", "Set EXPO_PUBLIC_SUPABASE_URL")
        & say(key && key !== "your-publishable-key", "The Supabase key in .env", "Set EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
    if (!filled) return;
    if (!say(!/^sb_secret_/.test(key), "The key is the public one", "This is the secret key. Take it out of .env and use the publishable key: everything in .env ends up in the app.")) return;

    const ask = (address) => fetch(`${url.replace(/\/$/, "")}${address}`, { headers: { apikey: key }, signal: AbortSignal.timeout(15000) }).catch(() => null);
    const login = await ask("/auth/v1/settings");
    if (!say(login?.ok, "Supabase answers with that key", login ? `It answered ${login.status}. Copy the address and key again.` : "No answer. Check the address, and that the project isn't paused.")) return;
    // Not signed in, so a table that exists refuses to answer, and one that doesn't is "not found".
    const missing = [];
    for (const table of ["workouts", "calendar_sessions", "invites", "garmin_workouts"]) {
        const reply = await ask(`/rest/v1/${table}?select=*&limit=1`);
        if (!reply || reply.status === 404) missing.push(table);
    }
    say(!missing.length, "The database's tables", `Not found: ${missing.join(", ")}. Run: npx supabase@3 db push --remote`);
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
