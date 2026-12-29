// Serves the built web app (npm run build:web) to this machine only. Tailscale or Cloudflare passes traffic to it over HTTPS.
const http = require("http"), fs = require("fs"), path = require("path"), zlib = require("zlib");
const garminApi = require("./garmin/api");

const root = path.resolve(__dirname, "../dist");
const port = Number(process.env.PORT) || 8090;
const types = {
    ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json",
    ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".ttf": "font/ttf", ".woff2": "font/woff2",
};
const isFile = (file) => fs.statSync(file, { throwIfNoEntry: false })?.isFile();

function findFile(url) {
    const file = path.join(root, decodeURIComponent(url.split("?")[0]));
    if (file !== root && !file.startsWith(root + path.sep)) return null;
    const exact = [file, file + ".html", path.join(file, "index.html")].find(isFile);
    if (exact) return exact;
    // Pages such as /app/workout/<id> are all served by "[id].html".
    const folder = path.dirname(file);
    if (path.extname(file) || !fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory()) return null;
    const page = fs.readdirSync(folder).find((name) => /^\[[^\]]+\]\.html$/.test(name));
    return page ? path.join(folder, page) : null;
}

// A home server has no pages on purpose: it only answers for Garmin.
if (!isFile(path.join(root, "index.html"))) console.warn("The app's pages haven't been built here. To make them, run: npm run build:web");

http.createServer((request, response) => {
    if (/^\/api\/garmin(\/|\?|$)/.test(request.url)) return garminApi(request, response);
    let file = null;
    try { file = findFile(request.url); } catch { /* a malformed address is just not found */ }
    if (!file) {
        response.writeHead(404, { "Content-Type": "text/plain" });
        return response.end("Not found");
    }
    const type = types[path.extname(file)] ?? "application/octet-stream";
    const zip = /text|json|svg/.test(type) && /\bgzip\b/.test(request.headers["accept-encoding"] ?? "");
    response.writeHead(200, {
        "Content-Type": type,
        // Files under _expo have a new name in every build; pages must always be fresh.
        "Cache-Control": file.includes(`${path.sep}_expo${path.sep}`) ? "public, max-age=31536000, immutable" : "no-cache",
        Vary: "Accept-Encoding",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY", // no other site may show the app inside its own page
        "Referrer-Policy": "same-origin",
        ...(zip && { "Content-Encoding": "gzip" }),
    });
    if (request.method === "HEAD") return response.end();
    const stream = fs.createReadStream(file).on("error", () => response.destroy());
    if (zip) stream.pipe(zlib.createGzip()).pipe(response);
    else stream.pipe(response);
}).on("error", (error) => {
    console.error(error.code === "EADDRINUSE" ? `Port ${port} is in use. HevyLoad may be running already.` : error.message);
    process.exit(1);
}).listen(port, "127.0.0.1", () => console.log(`HevyLoad is on http://localhost:${port}`));
