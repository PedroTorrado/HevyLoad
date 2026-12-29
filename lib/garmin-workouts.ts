import { fingerprint, sendProblem } from "../cloudflare/run-steps.mjs";
import type { PlanSession } from "./plan";
import { supabase } from "./supabase";

const asStored = ({ title, date, mode, status, details }: PlanSession) => ({ title, session_date: date, mode, status, details });

/** Why this session can't go to Garmin, or null when it can. */
export const garminProblem = (session: PlanSession) => sendProblem(asStored(session));

/** "sent" when Garmin has exactly this version, "changed" when it has an earlier one, "none" when it was never sent. */
export async function garminState(session: PlanSession): Promise<"none" | "sent" | "changed"> {
    const { data, error } = await supabase.from("garmin_workouts").select("fingerprint").eq("session_id", session.id).maybeSingle();
    if (error) throw error;
    return !data ? "none" : data.fingerprint === fingerprint(asStored(session)) ? "sent" : "changed";
}

export type GarminSendResult = "sent" | "old_left" | "disconnected" | "unavailable" | "forbidden" | "changed" | "renew" | "wait" | "failed";

/** Puts the session in the person's Garmin calendar. The fingerprint makes sure it is the version they are looking at. */
export async function sendToGarmin(session: PlanSession): Promise<GarminSendResult> {
    const { data: { session: login } } = await supabase.auth.getSession();
    try {
        const response = await fetch("/api/garmin/workout", {
            method: "POST",
            headers: { Authorization: `Bearer ${login?.access_token ?? ""}`, "Content-Type": "application/json" },
            body: JSON.stringify({ session_id: session.id, confirm: fingerprint(asStored(session)) }),
        });
        if (!response.headers.get("content-type")?.includes("application/json")) return "unavailable";
        const result = await response.json();
        if (result.status === "sent") return result.old_left ? "old_left" : "sent";
        if (result.status === "disconnected") return "disconnected";
        if (["forbidden", "renew", "wait"].includes(result.reason)) return result.reason;
        return ["changed", "status", "past", "mode", "steps", "outdated", "session"].includes(result.reason) ? "changed" : "failed";
    } catch {
        return "unavailable";
    }
}
