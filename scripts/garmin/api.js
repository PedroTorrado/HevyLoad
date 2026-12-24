// Lets the app connect to Garmin through this PC. Only the HevyLoad account named in ~/.hevyload-garmin/owner.txt may use it.
//   GET    /api/garmin        { status: "connected" | "code" | "disconnected" }
//   POST   /api/garmin/login  { email, password }   POST /api/garmin/code { code }
//   DELETE /api/garmin        forgets the saved login token
// The password is handed to garmin.py through its input, never stored, logged or put on a command line.
const { spawn } = require("child_process"), fs = require("fs"), os = require("os"), path = require("path"), readline = require("readline");

const home = process.env.HEVYLOAD_GARMIN_HOME || path.join(os.homedir(), ".hevyload-garmin");
const token = path.join(home, "garmin_tokens.json");
const python = process.env.HEVYLOAD_GARMIN_PYTHON || path.join(home, "venv", "Scripts", "python.exe");
const script = process.env.HEVYLOAD_GARMIN_SCRIPT || path.join(__dirname, "garmin.py");
const settings = Object.fromEntries(fs.readFileSync(path.join(__dirname, "../../.env"), "utf8").split(/\r?\n/)
    .map((line) => line.match(/^\s*(\w+)\s*=\s*"?([^"]*?)"?\s*$/)).filter(Boolean).map((match) => [match[1], match[2]]));

let attempt = null; // The sign-in in progress: Garmin may ask for a code before it finishes.

async function isOwner(request) {
    const bearer = request.headers.authorization;
    let owner = "";
    try { owner = fs.readFileSync(path.join(home, "owner.txt"), "utf8").trim(); } catch { /* nobody is allowed */ }
    if (!owner || !bearer?.startsWith("Bearer ")) return false;
    const response = await fetch(`${settings.EXPO_PUBLIC_SUPABASE_URL}/auth/v1/user`, {
        headers: { Authorization: bearer, apikey: settings.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY },
        signal: AbortSignal.timeout(10000),
    });
    return response.ok && (await response.json()).id === owner;
}

async function readJson(request) {
    let text = "";
    for await (const chunk of request) {
        text += chunk;
        if (text.length > 4096) throw new Error("too long");
    }
    return JSON.parse(text);
}

function begin() {
    const child = spawn(python, [script, "app-login"], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"], env: { ...process.env, PYTHONUTF8: "1" } });
    const mine = { child, waitingForCode: false, answer: null };
    const settle = (result) => { mine.answer?.(result); mine.answer = null; };
    const timer = setTimeout(() => child.kill(), 10 * 60 * 1000);
    child.stdin.on("error", () => {});
    readline.createInterface({ input: child.stdout }).on("line", (line) => {
        try {
            const result = JSON.parse(line);
            mine.waitingForCode = result.status === "code";
            // Finished either way, so another try needn't wait for the process to close.
            if (!mine.waitingForCode && attempt === mine) attempt = null;
            settle(result);
        } catch { /* not one of our messages */ }
    });
    const end = () => {
        clearTimeout(timer);
        if (attempt === mine) attempt = null;
        settle({ status: "error", reason: "failed" });
    };
    child.on("error", end).on("close", end);
    return mine;
}

const tell = (current, message) => new Promise((resolve) => {
    current.answer = resolve;
    current.child.stdin.write(JSON.stringify(message) + "\n");
});

async function answer(request) {
    const route = `${request.method} ${request.url.split("?")[0].replace(/\/$/, "")}`;
    if (route === "GET /api/garmin") return [200, { status: attempt?.waitingForCode ? "code" : fs.existsSync(token) ? "connected" : "disconnected" }];
    if (route === "DELETE /api/garmin") {
        attempt?.child.kill();
        fs.rmSync(token, { force: true });
        return [200, { status: "disconnected" }];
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
    if (attempt && !attempt.waitingForCode) return [409, { status: "error", reason: "wait" }];
    attempt?.child.kill(); // Starting again replaces a sign-in that was still waiting for its code.
    attempt = begin();
    return [200, await tell(attempt, { email: body.email.trim(), password: body.password })];
}

module.exports = async function garminApi(request, response) {
    let status = 500, body = { status: "error", reason: "failed" };
    try {
        [status, body] = await isOwner(request) ? await answer(request) : [403, { status: "error", reason: "forbidden" }];
    } catch { /* keep the plain failure; details could contain what was typed */ }
    response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    response.end(JSON.stringify(body));
};
