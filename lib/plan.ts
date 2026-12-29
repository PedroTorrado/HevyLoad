import { differenceInCalendarDays, parseISO } from "date-fns";
import { describeSteps } from "../cloudflare/run-steps.mjs";
import { getLocalYYYYMMDD } from "./date-utils";
import type { CalendarProgram, CalendarSession, CalendarSessionDetails, CalendarSessionStatus } from "./program-calendar";
import type { PlanEvent } from "./plan-events";
import { guideLoad } from "./effort";
import { currentUser, supabase } from "./supabase";

type ExercisePlan = NonNullable<CalendarSessionDetails["exercises"]>[number] & { load_kg?: number };

export interface PlanSession extends CalendarSession {
    workout_id: string | null;
}

/** One edit to a session. `session` covers moves, swaps and new prescriptions. */
export interface PlanEdit {
    kind: "load" | "pace" | "notes" | "session";
    name?: string;
    load?: string | null;
    pace?: string | null;
    notes?: string | null;
    date?: string;
    title?: string;
    mode?: string;
    status?: CalendarSessionStatus;
    details?: CalendarSessionDetails;
}

/** A change to the plan: `review` comes from Claude, `rule` from the automatic plan rules. */
export interface PlanChange {
    id: string;
    session_id: string | null;
    source: "rule" | "review" | "user";
    reason: string;
    evidence: Record<string, unknown>;
    before: PlanEdit | null;
    after: PlanEdit | null;
    status: "applied" | "proposed" | "reverted" | "rejected";
    created_at: string;
}

export interface Plan {
    program: CalendarProgram;
    events: (PlanEvent & { id: string })[];
    sessions: PlanSession[];
    changes: PlanChange[];
}

/** The plan that has started, with its sessions and every change made or suggested. Null without a plan. */
export async function loadPlan(): Promise<Plan | null> {
    const user = await currentUser();
    if (!user) return null;
    const { data: programs, error } = await supabase
        .from("calendar_programs").select("*").eq("user_id", user.id).eq("is_archived", false).order("start_date", { ascending: false });
    if (error) throw error;
    if (!programs?.length) return null;
    const today = getLocalYYYYMMDD();
    const program = programs.find((item) => item.start_date <= today) ?? programs[programs.length - 1];

    const [sessionsRes, changesRes, eventsRes] = await Promise.all([
        supabase.from("calendar_sessions").select("*").eq("program_id", program.id).order("session_date"),
        supabase.from("calendar_session_adjustments")
            .select("id, session_id, source, reason, evidence, before, after, status, created_at")
            .eq("program_id", program.id).order("created_at", { ascending: false }),
        supabase.from("calendar_program_events").select("id, name, date:event_date, location, category, target").eq("program_id", program.id),
    ]);
    if (sessionsRes.error) throw sessionsRes.error;
    if (changesRes.error) throw changesRes.error;
    if (eventsRes.error) throw eventsRes.error;
    return {
        program: program as CalendarProgram,
        events: eventsRes.data ?? [],
        sessions: (sessionsRes.data ?? []).map((row) => ({ ...row, date: row.session_date, details: row.details ?? {} }) as PlanSession),
        changes: (changesRes.data ?? []) as PlanChange[],
    };
}

/** Suggestions still worth deciding: a session that is done or in the past can no longer change. */
export function openSuggestions(plan: Plan): PlanChange[] {
    const today = getLocalYYYYMMDD();
    return plan.changes.filter((change) => {
        if (change.status !== "proposed") return false;
        if (!change.session_id) return true;
        const session = plan.sessions.find((item) => item.id === change.session_id);
        return session?.status === "planned" && session.date >= today;
    });
}

export async function decideChange(id: string, action: "accept" | "reject" | "undo") {
    const { error } = await supabase.rpc("plan_set_adjustment", { p_adjustment_id: id, p_action: action });
    if (error) throw error;
}

export async function setSessionStatus(id: string, status: CalendarSessionStatus) {
    const now = new Date().toISOString();
    const { error } = await supabase.from("calendar_sessions")
        .update({ status, completed_at: status === "completed" ? now : null, updated_at: now }).eq("id", id);
    if (error) throw error;
}

export function planWeek(program: { start_date: string; duration_weeks: number }, date: string): number {
    const week = Math.floor(differenceInCalendarDays(parseISO(date), parseISO(program.start_date)) / 7) + 1;
    return Math.min(Math.max(week, 1), program.duration_weeks);
}

/** The heaviest barbell lift of a session, for drawing the loaded bar. */
export function mainBarbellLift(details: CalendarSessionDetails | undefined): { name: string; weight: number; exercise: ExercisePlan } | null {
    let best: { name: string; weight: number; exercise: ExercisePlan } | null = null;
    for (const exercise of (details?.exercises ?? []) as ExercisePlan[]) {
        const weight = Number(exercise.load_kg);
        if (/barbell/i.test(exercise.name) && weight > 20 && weight > (best?.weight ?? 0)) best = { name: exercise.name, weight, exercise };
    }
    return best;
}

export function prescription(exercise: { sets?: number; reps?: string }): string {
    if (exercise.sets && exercise.reps) return `${exercise.sets} × ${exercise.reps}`;
    return exercise.reps ?? (exercise.sets ? String(exercise.sets) : "");
}

export interface ChangeLine {
    field: "date" | "title" | "status" | "pace" | "distance" | "duration" | "notes" | "warmup" | "cooldown" | "exercise" | "steps";
    name?: string;
    from?: string;
    to?: string;
}

const text = (value: unknown) => value === null || value === undefined ? undefined : String(value);

/** What an edit changes, field by field, leaving out anything that stays the same. */
export function describeEdit(before: PlanEdit | null, after: PlanEdit | null, language?: string): ChangeLine[] {
    if (!after) return [];
    const lines: ChangeLine[] = [];
    const add = (field: ChangeLine["field"], from: unknown, to: unknown, name?: string) => {
        if (text(from) !== text(to)) lines.push({ field, from: text(from), to: text(to), name });
    };
    if (after.kind === "load") add("exercise", before?.load, after.load, after.name);
    if (after.kind === "pace") add("pace", before?.pace, after.pace);
    if (after.kind === "notes") {
        // Rules append to the notes, so show only the added part.
        const old = before?.notes ?? "";
        const next = after.notes ?? "";
        if (old && next.startsWith(old)) add("notes", undefined, next.slice(old.length).trim());
        else add("notes", before?.notes, after.notes);
    }
    if (after.kind === "session") {
        if (after.date) add("date", before?.date, after.date);
        if (after.title) add("title", before?.title, after.title);
        if (after.status) add("status", before?.status, after.status);
        const next = after.details ?? {};
        const old = before?.details ?? {};
        if ("pace" in next) add("pace", old.pace, next.pace);
        if ("distance_km" in next) add("distance", old.distance_km, next.distance_km);
        if ("duration_minutes" in next) add("duration", old.duration_minutes, next.duration_minutes);
        if ("run_steps" in next) add("steps", old.run_steps && describeSteps(old.run_steps, language), next.run_steps && describeSteps(next.run_steps, language));
        if ("exercises" in next) {
            const summary = (item?: ExercisePlan) => item ? [prescription(item), guideLoad(item).text, item.rpe && `RPE ${item.rpe}`].filter(Boolean).join(", ") : undefined;
            const oldList = (old.exercises ?? []) as ExercisePlan[];
            const nextList = (next.exercises ?? []) as ExercisePlan[];
            for (const item of nextList) add("exercise", summary(oldList.find((other) => other.name === item.name)), summary(item), item.name);
            for (const item of oldList) if (!nextList.some((other) => other.name === item.name)) add("exercise", summary(item), undefined, item.name);
        }
        for (const field of ["warmup", "cooldown", "notes"] as const) if (field in next) add(field, old[field], next[field]);
    }
    return lines;
}
