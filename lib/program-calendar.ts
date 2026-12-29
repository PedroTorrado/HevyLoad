import type { RunSteps } from "../cloudflare/run-steps.mjs";
import { getLocalYYYYMMDD } from "./date-utils";

export type CalendarMode = "running" | "weight_training" | "combined" | "other";
export type CalendarSessionMode = "running" | "weight_training" | "other" | "rest";
export type CalendarSessionStatus = "planned" | "completed" | "partial" | "swapped" | "skipped";

export interface CalendarSessionDetails {
    warmup?: string;
    cooldown?: string;
    distance_km?: number;
    duration_minutes?: number;
    pace?: string;
    exercises?: {
        name: string;
        sets?: number;
        reps?: string;
        load?: string;
        rpe?: number;
    }[];
    notes?: string;
    /** A run's structured steps, for the watch. */
    run_steps?: RunSteps;
    /** The pace, distance and time the steps were written for. The database fills it in. */
    run_steps_for?: Record<string, unknown>;
}

export interface ImportedCalendarSession {
    date: string;
    mode: CalendarSessionMode;
    title: string;
    details?: CalendarSessionDetails;
}

export interface CalendarProgramOverview {
    objective?: string;
    target_outcome?: string;
    weekly_structure?: string;
    progression?: string;
    intensity_guidance?: string;
    recovery_guidance?: string;
    equipment?: string;
    success_metrics?: string[];
    notes?: string;
}

export interface ImportedCalendarProgram {
    name: string;
    mode: CalendarMode;
    start_date: string;
    duration_weeks: number;
    /** What the plan works towards. Without it, the plan's own name and last day are used. */
    event?: { name: string; date: string };
    overview?: CalendarProgramOverview;
    sessions: ImportedCalendarSession[];
}

export interface CalendarProgram extends ImportedCalendarProgram {
    id: string;
    source_prompt: string;
    /** The plan as it was imported. */
    definition?: Partial<ImportedCalendarProgram> | null;
    event_name: string | null;
    event_date: string | null;
    created_at: string;
    updated_at: string;
}

export interface CalendarSession extends ImportedCalendarSession {
    id: string;
    program_id: string;
    status: CalendarSessionStatus;
    completion_notes: string | null;
    completed_at: string | null;
}

export interface CalendarSuggestion {
    id: string;
    program_id: string;
    suggestion_date: string | null;
    title: string;
    summary: string;
    evidence: string;
    changes: Record<string, unknown>;
    priority: "low" | "medium" | "high";
    created_at: string;
}

function isDate(value: unknown): value is string {
    return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00`));
}

function isMode(value: unknown): value is CalendarMode {
    return value === "running" || value === "weight_training" || value === "combined" || value === "other";
}

function isSessionMode(value: unknown): value is CalendarSessionMode {
    return value === "running" || value === "weight_training" || value === "other" || value === "rest";
}

export function validateImportedProgram(value: unknown): { program: ImportedCalendarProgram | null; error: string | null } {
    if (!value || typeof value !== "object") return { program: null, error: "The import must be a JSON object." };
    const raw = value as Partial<ImportedCalendarProgram>;
    if (typeof raw.name !== "string" || !raw.name.trim()) return { program: null, error: "The program needs a name." };
    if (!isMode(raw.mode)) return { program: null, error: "The program mode is invalid." };
    if (!isDate(raw.start_date)) return { program: null, error: "The start_date must use YYYY-MM-DD." };
    const durationWeeks = raw.duration_weeks;
    if (typeof durationWeeks !== "number" || !Number.isInteger(durationWeeks) || durationWeeks < 1 || durationWeeks > 104) {
        return { program: null, error: "duration_weeks must be between 1 and 104." };
    }
    if (raw.event != null && (typeof raw.event !== "object" || typeof raw.event.name !== "string" || !raw.event.name.trim() || !isDate(raw.event.date))) {
        return { program: null, error: "The event needs a name and a date (YYYY-MM-DD)." };
    }
    if (!Array.isArray(raw.sessions)) return { program: null, error: "The program needs a sessions array." };
    const startTime = Date.parse(`${raw.start_date}T00:00:00`);
    const end = new Date(startTime);
    end.setDate(end.getDate() + durationWeeks * 7 - 1);
    const endTime = end.getTime();
    const sessions: ImportedCalendarSession[] = [];
    for (const rawSession of raw.sessions) {
        if (!rawSession || typeof rawSession !== "object") return { program: null, error: "Every session must be an object." };
        const session = rawSession as Partial<ImportedCalendarSession>;
        if (!isDate(session.date) || !isSessionMode(session.mode) || typeof session.title !== "string" || !session.title.trim()) {
            return { program: null, error: "Each session needs a valid date, mode, and title." };
        }
        if (session.mode === "rest") continue;
        const sessionTime = Date.parse(`${session.date}T00:00:00`);
        if (sessionTime < startTime || sessionTime > endTime) {
            return { program: null, error: `Session "${session.title}" is outside the program date range.` };
        }
        sessions.push({ date: session.date, mode: session.mode, title: session.title.trim(), details: session.details ?? {} });
    }
    return {
        program: { name: raw.name.trim(), mode: raw.mode, start_date: raw.start_date, duration_weeks: durationWeeks, ...(raw.event && { event: raw.event }), overview: raw.overview, sessions },
        error: null,
    };
}

export function extractJsonFromResponse(text: string): unknown {
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i)?.[1] ?? text;
    return JSON.parse(fenced.trim());
}

export function sessionForDate(sessions: CalendarSession[], date: Date): CalendarSession[] {
    const key = getLocalYYYYMMDD(date);
    return sessions.filter((session) => session.date === key);
}

export function parsePaceSeconds(pace: string): number | null {
    const match = pace.trim().match(/(?:^|\s)(\d{1,2}):([0-5]\d)(?:\s*\/?\s*(?:km|kilometer|kilometre))?/i);
    if (!match) return null;
    return Number(match[1]) * 60 + Number(match[2]);
}

export function formatPace(secondsPerKm: number): string {
    const rounded = Math.max(0, Math.round(secondsPerKm));
    return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, "0")}/km`;
}
