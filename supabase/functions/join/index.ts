// Turns an invite link into one account, while sign-ups stay off for everyone else.
//   POST { code }                                   { ok: true } while the invite can be used
//   POST { code, email, password, name, birth }     makes the account and uses the invite up
// Anything else answers { reason: "invite" | "email" | "password" | "failed" }. The code is the only key, so no sign-in is asked for.
import { createClient } from "npm:@supabase/supabase-js@2";

const secret = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(Deno.env.get("SUPABASE_URL")!, secret, { auth: { persistSession: false, autoRefreshToken: false } });

const headers = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Cache-Control": "no-store",
};
const answer = (body: object) => Response.json(body, { headers });
const text = (value: unknown, longest: number) => typeof value === "string" && value.trim() && value.length <= longest ? value : null;

async function sha256(value: string) {
    const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
    return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function join(request: Request) {
    const asked = await request.json().catch(() => null);
    if (typeof asked?.code !== "string" || !/^[0-9a-f]{40}$/.test(asked.code)) return { reason: "invite" };
    const hash = await sha256(asked.code), now = new Date().toISOString();

    if (asked.email === undefined) {
        const { data, error } = await admin.from("invites").select("id").eq("code_hash", hash).is("used_at", null).gt("expires_at", now).maybeSingle();
        if (error) throw error;
        return data ? { ok: true } : { reason: "invite" };
    }

    const email = text(asked.email, 254)?.trim(), password = text(asked.password, 72), name = text(asked.name, 100)?.trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { reason: "email" };
    if (!password || password.length < 8) return { reason: "password" };
    if (!name || !/^\d{2}\/\d{2}\/\d{4}$/.test(asked.birth)) return { reason: "failed" };

    // Taken before the account is made, in one step, so two people can't use the same link at once.
    const { data: invite, error } = await admin.from("invites").update({ used_at: now })
        .eq("code_hash", hash).is("used_at", null).gt("expires_at", now).select("id").maybeSingle();
    if (error) throw error;
    if (!invite) return { reason: "invite" };

    // No confirmation email: whoever holds the link was invited in person.
    const made = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: name, date_of_birth: asked.birth } })
        .catch((problem) => ({ data: { user: null }, error: problem }));
    if (!made.data.user) {
        await admin.from("invites").update({ used_at: null }).eq("id", invite.id); // They can try again with the same link.
        const code = made.error?.code;
        if (code === "email_exists" || code === "email_address_invalid") return { reason: "email" };
        if (code === "weak_password") return { reason: "password" };
        throw made.error;
    }
    await admin.from("invites").update({ used_by: made.data.user.id }).eq("id", invite.id);
    return { ok: true };
}

Deno.serve(async (request: Request) => {
    if (request.method === "OPTIONS") return new Response(null, { headers });
    if (request.method !== "POST") return new Response(null, { status: 405, headers });
    try {
        return answer(await join(request));
    } catch (error) {
        console.error("join:", (error as Error)?.message); // never what was typed
        return answer({ reason: "failed" });
    }
});
