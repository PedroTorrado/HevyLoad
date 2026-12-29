// Prepares the Garmin connection on this computer, for one HevyLoad account: npm run garmin:setup -- ACCOUNT-ID
// Garmin's sign-in itself happens later in the app, under Profile > Garmin.
const { execFileSync } = require("child_process"), fs = require("fs"), path = require("path");
const store = require("./store");

const id = (process.argv[2] ?? "").trim().toLowerCase();
if (!store.ID.test(id)) {
    console.error("Add your account id: npm run garmin:setup -- 00000000-0000-0000-0000-000000000000\nYou find it in Supabase under Authentication > Users > your user > User UID.");
    process.exit(1);
}

const run = (command, args) => execFileSync(command, args, { stdio: "inherit" });
fs.mkdirSync(store.home, { recursive: true, mode: 0o700 });
if (!fs.existsSync(store.python)) {
    const venv = path.join(store.home, "venv");
    const python = ["python3", "python", "py"].find((name) => {
        try { return /^Python 3\.(1[2-9]|[2-9][0-9])/.test(execFileSync(name, ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })); } catch { return false; }
    });
    if (!python) {
        console.error("Python 3.12 or newer wasn't found. Install it from https://www.python.org/downloads and try again.");
        process.exit(1);
    }
    run(python, ["-m", "venv", venv]);
}
run(store.python, ["-m", "pip", "install", "--quiet", "--disable-pip-version-check", "-r", path.join(__dirname, "../../server/requirements.txt")]);
if (!store.accounts().includes(id)) fs.appendFileSync(store.list, `${id}\n`);
console.log("Garmin is ready for that account. Start HevyLoad with: npm run serve\nThen connect Garmin in the app, under Profile > Garmin.");
