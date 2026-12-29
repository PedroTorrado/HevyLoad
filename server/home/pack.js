// Puts the Garmin connection for a home server into hevyload-garmin.tar.gz. Run it with: npm run server:pack-home
const { execFileSync } = require("child_process"), fs = require("fs"), os = require("os"), path = require("path");

const root = path.resolve(__dirname, "../.."), out = path.join(root, "hevyload-garmin.tar.gz");
const parts = ["scripts/serve-web.js", "scripts/garmin/api.js", "scripts/garmin/read.js", "scripts/garmin/send.js", "cloudflare/run-steps.mjs", "scripts/garmin/store.js", "scripts/garmin/garmin.py",
    "server/requirements.txt", "server/home/setup.sh", "server/home/tunnel.sh", "server/home/hevyload-garmin-home.service", "server/home/hevyload-tunnel.service"];
// Only the two public settings the service reads. Everything else in .env stays here.
const settings = fs.readFileSync(path.join(root, ".env"), "utf8").split(/\r?\n/).filter((line) => /^\s*EXPO_PUBLIC_SUPABASE_(URL|PUBLISHABLE_KEY)\s*=/.test(line));
if (settings.length !== 2) throw new Error("The two EXPO_PUBLIC_SUPABASE_ settings weren't found in .env");

const stage = fs.mkdtempSync(path.join(os.tmpdir(), "hevyload-pack-"));
try {
    fs.writeFileSync(path.join(stage, ".env"), settings.join("\n") + "\n");
    for (const part of parts) {
        fs.mkdirSync(path.dirname(path.join(stage, part)), { recursive: true });
        fs.writeFileSync(path.join(stage, part), fs.readFileSync(path.join(root, part), "utf8").replace(/\r\n/g, "\n"));
    }
    // Relative names, because some versions of tar take "C:" for another computer.
    execFileSync("tar", ["-czf", "package.tar.gz", ".env", "scripts", "cloudflare", "server"], { cwd: stage, stdio: "inherit" });
    fs.copyFileSync(path.join(stage, "package.tar.gz"), out);
} finally {
    fs.rmSync(stage, { recursive: true, force: true });
}
console.log(`hevyload-garmin.tar.gz is ready (${Math.ceil(fs.statSync(out).size / 1024)} KB)`);
