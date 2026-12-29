// Builds the app for Cloudflare into dist-cloudflare. Run it with: npm run build:cloudflare
const { execFileSync } = require("child_process"), fs = require("fs"), path = require("path");

const root = path.resolve(__dirname, ".."), out = path.join(root, "dist-cloudflare");
// The address in .env can be a private one, so it is left empty here. --clear: a cached file could still hold it.
execFileSync(process.execPath, [require.resolve("expo/bin/cli"), "export", "--platform", "web", "--clear", "--output-dir", out], {
    cwd: root, stdio: "inherit", env: { ...process.env, EXPO_PUBLIC_APP_ADDRESS: "" },
});
fs.copyFileSync(path.join(__dirname, "_headers"), path.join(out, "_headers"));

const files = fs.readdirSync(out, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name));
for (const file of files) {
    if (/\.(html|js|json)$/.test(file) && /[\w-]+\.ts\.net/.test(fs.readFileSync(file, "utf8"))) throw new Error(`${path.relative(root, file)} contains a private Tailscale address.`);
    if (path.basename(file) === "[id].html") fs.renameSync(file, path.join(path.dirname(file), "_id.html")); // see worker.js
}
console.log(`${files.length} files are ready in dist-cloudflare`);
