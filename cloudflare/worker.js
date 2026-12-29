import { mcp } from "./mcp.js";

// Runs only when no built file matches the address.
export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        // Garmin runs on a home server behind a Cloudflare tunnel. When it is off, the app says so.
        if (/^\/api\/garmin(\/|$)/.test(url.pathname)) {
            const reply = env.GARMIN_ADDRESS && await fetch(new Request(new URL(url.pathname + url.search, env.GARMIN_ADDRESS), request)).catch(() => null);
            return reply && reply.headers.get("content-type")?.includes("application/json") ? reply : new Response("The Garmin server is offline", { status: 503 });
        }
        const reply = await mcp(request, env); // Claude, see mcp.js
        if (reply) return reply;
        // Pages such as /app/workout/<id> share one file, "_id.html".
        const [, folder] = url.pathname.match(/^(\/app\/(?:workout|exercise|session))\/[^/]+\/?$/) ?? [];
        if (!folder || !["GET", "HEAD"].includes(request.method)) return new Response("Not found", { status: 404 });
        return env.ASSETS.fetch(new Request(new URL(`${folder}/_id`, url), request));
    },
};
