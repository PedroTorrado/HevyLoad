// Puts what the server needs into hevyload-server.tar.gz. Run it with: npm run server:pack
const { execFileSync } = require("child_process"), fs = require("fs"), path = require("path");

process.chdir(path.resolve(__dirname, ".."));
// These settings are built into the public app anyway. Anything else in .env could be private, so it must not travel.
const extra = fs.readFileSync(".env", "utf8").split(/\r?\n/).filter((line) => /^\s*[^#\s]/.test(line) && !/^\s*EXPO_PUBLIC_\w+\s*=/.test(line));
if (extra.length) throw new Error(".env has settings that don't start with EXPO_PUBLIC_. Move them out before packing.");
if (/_APP_ADDRESS=.*\.ts\.net/.test(fs.readFileSync(".env", "utf8"))) console.warn("Note: EXPO_PUBLIC_APP_ADDRESS is still the Tailscale address. Change it to the new one before the real upload.");
const windows = fs.readdirSync("server").filter((name) => /\.(sh|service|timer|txt)$/.test(name) && fs.readFileSync(path.join("server", name)).includes("\r\n"));
if (windows.length) throw new Error(`Windows line endings won't work on the server: ${windows.join(", ")}`);
execFileSync("tar", ["--exclude=__pycache__", "--exclude=server/home", "-czf", "hevyload-server.tar.gz", ".env", "dist", "scripts", "cloudflare/run-steps.mjs", "server"], { stdio: "inherit" });
console.log(`hevyload-server.tar.gz is ready (${(fs.statSync("hevyload-server.tar.gz").size / 1e6).toFixed(1)} MB)`);
