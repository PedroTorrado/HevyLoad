// Who may connect Garmin, and each person's login token. Every token is encrypted in a file of its own.
//   HEVYLOAD_GARMIN_HOME      folder for the tokens (default ~/.hevyload-garmin)
//   HEVYLOAD_GARMIN_ACCOUNTS  file with one HevyLoad account id per line (default owner.txt in that folder)
//   HEVYLOAD_GARMIN_KEY_FILE  the encryption key, 32 bytes in base64 (default: made on first use in that folder)
const crypto = require("crypto"), fs = require("fs"), os = require("os"), path = require("path");

const home = process.env.HEVYLOAD_GARMIN_HOME || path.join(os.homedir(), ".hevyload-garmin");
const oldToken = path.join(home, "garmin_tokens.json"); // Before 25 December 2026 the only token was kept here, unencrypted.
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const env = path.join(__dirname, "../../.env");
if (!fs.existsSync(env)) throw new Error("There is no .env file yet. Copy .env.example to .env and fill it in: see README.md");
const settings = Object.fromEntries(fs.readFileSync(env, "utf8").split(/\r?\n/)
    .map((line) => line.match(/^\s*(\w+)\s*=\s*"?([^"]*?)"?\s*$/)).filter(Boolean).map((match) => [match[1], match[2]]));

const list = process.env.HEVYLOAD_GARMIN_ACCOUNTS || path.join(home, "owner.txt");
/** The accounts that may connect Garmin. With no list, nobody may. */
function accounts() {
    let text = "";
    try { text = fs.readFileSync(list, "utf8"); } catch { /* nobody */ }
    return text.split(/\r?\n/).map((line) => line.replace(/#.*/, "").trim().toLowerCase()).filter((line) => ID.test(line));
}

function key() {
    const given = process.env.HEVYLOAD_GARMIN_KEY_FILE, file = given || path.join(home, "key");
    if (!given && !fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32).toString("base64"), { mode: 0o600, flag: "wx" });
    const value = Buffer.from(fs.readFileSync(file, "utf8").trim(), "base64");
    if (value.length !== 32) throw new Error("The Garmin key file must hold 32 bytes in base64");
    return value;
}

function fileOf(user) {
    if (!ID.test(user)) throw new Error("Not an account id");
    return path.join(home, "users", `${user}.json`);
}

const usesOldToken = (user) => accounts()[0] === user && fs.existsSync(oldToken);

/** { token, renew } for one person, or null when they aren't connected. `renew` means Garmin wants them to sign in again. */
function load(user) {
    const file = fileOf(user);
    if (!fs.existsSync(file)) return usesOldToken(user) ? { token: fs.readFileSync(oldToken, "utf8"), renew: false } : null;
    const { iv, tag, data } = JSON.parse(fs.readFileSync(file, "utf8"));
    const open = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
    open.setAAD(Buffer.from(user)); // A token copied to another person's file won't open.
    open.setAuthTag(Buffer.from(tag, "base64"));
    return JSON.parse(Buffer.concat([open.update(Buffer.from(data, "base64")), open.final()]).toString("utf8"));
}

function save(user, { token, renew = false }) {
    const file = fileOf(user), iv = crypto.randomBytes(12), draft = `${file}.${process.pid}.tmp`;
    const seal = crypto.createCipheriv("aes-256-gcm", key(), iv);
    seal.setAAD(Buffer.from(user));
    const data = Buffer.concat([seal.update(JSON.stringify({ token, renew }), "utf8"), seal.final()]);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(draft, JSON.stringify({ iv: iv.toString("base64"), tag: seal.getAuthTag().toString("base64"), data: data.toString("base64") }), { mode: 0o600 });
    fs.renameSync(draft, file);
    if (usesOldToken(user)) fs.rmSync(oldToken);
}

function remove(user) {
    fs.rmSync(fileOf(user), { force: true });
    if (usesOldToken(user)) fs.rmSync(oldToken);
}

const python = process.env.HEVYLOAD_GARMIN_PYTHON || path.join(home, "venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
const script = process.env.HEVYLOAD_GARMIN_SCRIPT || path.join(__dirname, "garmin.py");

module.exports = { ID, home, list, accounts, load, save, remove, settings, python, script };
