import { publicAddress } from "./address";
import { supabase } from "./supabase";

export interface Invite { id: string; name: string; expires_at: string; used_at: string | null }

/** Whether this person runs HevyLoad, and so may invite others. The database checks it again. */
export async function canInvite() {
    const { data } = await supabase.from("app_owners").select("user_id").maybeSingle();
    return Boolean(data);
}

export async function loadInvites() {
    const { data, error } = await supabase.from("invites").select("id, name, expires_at, used_at").order("created_at", { ascending: false });
    if (error) throw error;
    return data as Invite[];
}

/** The link works once. Its code comes after "#", which browsers don't send to the web server. */
export async function createInvite(name: string) {
    const { data, error } = await supabase.rpc("invite_create", { p_name: name });
    if (error) throw error;
    return `${publicAddress() ?? window.location.origin}/auth/signup#invite=${data}`;
}

export async function removeInvite(id: string) {
    const { error } = await supabase.from("invites").delete().eq("id", id);
    if (error) throw error;
}

type Refusal = "invite" | "email" | "password" | "failed";

/** Asks supabase/functions/join. Returns null when it worked. With only a code, it checks the invite. */
export async function join(details: { code: string; email?: string; password?: string; name?: string; birth?: string }): Promise<Refusal | null> {
    const { data, error } = await supabase.functions.invoke("join", { body: details });
    if (error) return "failed";
    return data?.ok ? null : data?.reason ?? "failed";
}
