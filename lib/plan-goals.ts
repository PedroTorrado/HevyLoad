import { getLocalYYYYMMDD } from "./date-utils";
import type { PlanEvent } from "./plan-events";
import { currentUser, supabase } from "./supabase";

export type GoalStatus = "achieved" | "ahead" | "on_track" | "in_progress" | "behind" | "no_data";

export interface PlanGoal {
    id: string;
    /** A race_time goal is the finish time of an event, whatever is done in it. */
    kind: "lift_rm" | "run_time" | "race_time" | "custom";
    label: string;
    /** For a lift_rm goal: the lift, for how many reps, and the lifter's max now. Missing until the database update is applied. */
    exercise?: string | null;
    reps?: number | null;
    max_kg?: number | null;
    direction: "increase" | "decrease";
    target: number;
    target_text: string;
    target_date: string;
    baseline: number | null;
    baseline_text: string;
    current: number | null;
    current_text: string;
    status: GoalStatus;
    checkpoint: { session_id: string; title: string; date: string; status: string } | null;
}

export interface PlanAchievement {
    kind: string;
    icon: string;
    title: string;
    detail: string;
    date: string | null;
}

export interface PlanProgress {
    start_date: string;
    /** The next event first, past ones last. */
    events: (PlanEvent & { id: string; days_to_event: number })[];
    /** The next event, or else the last one. Without events, the plan itself and its last day. */
    event_name: string;
    event_date: string;
    days_to_event: number;
    targets: PlanGoal[];
    achievements: PlanAchievement[];
    stats: { sessions_done: number; sessions_due: number; week: number; weeks: number };
}

/** Progress for the active plan, or null when there is no active plan. */
export async function loadPlanProgress(): Promise<PlanProgress | null> {
    const user = await currentUser();
    if (!user) return null;

    const { data: programs, error: programsError } = await supabase
        .from("calendar_programs")
        .select("id, start_date")
        .eq("user_id", user.id)
        .eq("is_archived", false)
        .order("start_date", { ascending: false });
    if (programsError) throw programsError;
    if (!programs?.length) return null;

    // Prefer the plan that has already started over one queued for later.
    const today = getLocalYYYYMMDD();
    const program = programs.find((item) => item.start_date <= today) ?? programs[programs.length - 1];

    const { data, error } = await supabase.rpc("plan_progress", {
        p_program_id: program.id,
        p_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    });
    if (error) throw error;
    return data ? { ...data, start_date: program.start_date } as PlanProgress : null;
}

/** Goals that share a test day, in date order. */
export function groupGoalsByDate(goals: PlanGoal[]): { date: string; goals: PlanGoal[] }[] {
    const byDate = new Map<string, PlanGoal[]>();
    for (const goal of goals) byDate.set(goal.target_date, [...(byDate.get(goal.target_date) ?? []), goal]);
    return [...byDate].sort(([a], [b]) => a.localeCompare(b)).map(([date, items]) => ({ date, goals: items }));
}

/** The next strength goal of each lift that a workout has, in the order of the workout. */
export function liftGoals(goals: PlanGoal[], exercises: { name: string }[] | undefined, date: string): PlanGoal[] {
    const lifts = [...new Set((exercises ?? []).map((item) => liftName(item.name)))];
    return lifts.flatMap((lift) => goals
        .filter((goal) => goal.kind === "lift_rm" && goal.exercise === lift && goal.max_kg && goal.status !== "achieved" && goal.target_date >= date)
        .sort((a, b) => a.target_date.localeCompare(b.target_date)).slice(0, 1));
}

/** "Bench Press (Barbell): top triple" is the lift "Bench Press (Barbell)". */
export const liftName = (exercise: string) => exercise.split(":")[0].trim();

export function formatSeconds(totalSeconds: number): string {
    const total = Math.round(totalSeconds);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = String(total % 60).padStart(2, "0");
    return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}
