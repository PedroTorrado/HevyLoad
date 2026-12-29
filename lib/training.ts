import { getLocalYYYYMMDD } from "./date-utils";
import type { WeighIn } from "./measurements";
import { dotsPoints, estimateOneRepMax, getSbdLift, type SbdLift } from "./strength";
import { supabase } from "./supabase";

export interface TrainingSet {
    id: string;
    weight_kg: number | null;
    reps: number | null;
    distance_km: number | null;
    duration_s: number | null;
    exercise_id: string;
    exercises: { name: string; muscle_group: string | null } | null;
}

export interface TrainingWorkout {
    id: string;
    title: string | null;
    start_time: string;
    end_time: string | null;
    sets: TrainingSet[];
}

const RUN_WORDS = ["run", "jog", "treadmill", "corrida", "correr", "carrera", "passadeira", "laufen", "corsa"];
const SAME_RUN_MS = 10 * 60 * 1000;

export function isRunName(name: string | null | undefined): boolean {
    return RUN_WORDS.some((word) => (name ?? "").toLowerCase().includes(word));
}

/** Drops a run that was saved again from another app: both are only a run, and start within ten minutes of each other. */
export function withoutRepeatedRuns<T extends { start_time: string; sets: { exercises?: { name: string } | null }[] }>(workouts: T[]): T[] {
    const runStarts: number[] = [];
    return workouts.filter((workout) => {
        if (!workout.sets.length || !workout.sets.every((set) => isRunName(set.exercises?.name))) return true;
        const start = Date.parse(workout.start_time);
        if (runStarts.some((other) => Math.abs(other - start) < SAME_RUN_MS)) return false;
        runStarts.push(start);
        return true;
    });
}

/** Every workout with its sets, oldest first. With dates, only those from `from` up to, but not including, `to`. */
export async function loadTraining(from = new Date(0), to = new Date("9999-01-01")): Promise<TrainingWorkout[]> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return [];
    const workouts: TrainingWorkout[] = [];
    const page = 500;
    for (let first = 0; ; first += page) {
        const { data, error } = await supabase
            .from("workouts")
            .select("id, title, start_time, end_time, sets(id, weight_kg, reps, distance_km, duration_s, exercise_id, exercises(name, muscle_group))")
            .eq("user_id", user.id)
            .gte("start_time", from.toISOString())
            .lt("start_time", to.toISOString())
            .order("start_time", { ascending: true })
            .order("id", { ascending: true })
            .range(first, first + page - 1);
        if (error) throw error;
        workouts.push(...(data ?? []) as unknown as TrainingWorkout[]);
        if (!data || data.length < page) return withoutRepeatedRuns(workouts);
    }
}

export interface TrainingRecord {
    id: string;
    workout_id: string;
    date: string;
    exercise: string;
    weight: number;
    reps: number;
    estimate: number;
}

/** Each time an exercise's estimated max went up, newest first. At most one per exercise per workout. */
export function findRecords(workouts: TrainingWorkout[]): TrainingRecord[] {
    const best = new Map<string, number>();
    const records: TrainingRecord[] = [];
    for (const workout of workouts) {
        const inWorkout = new Map<string, TrainingRecord>();
        for (const set of workout.sets) {
            const estimate = estimateOneRepMax(set.weight_kg, set.reps);
            if (estimate === null || estimate <= (best.get(set.exercise_id) ?? 0)) continue;
            best.set(set.exercise_id, estimate);
            inWorkout.set(set.exercise_id, {
                id: set.id,
                workout_id: workout.id,
                date: workout.start_time,
                exercise: set.exercises?.name ?? "",
                weight: set.weight_kg!,
                reps: set.reps!,
                estimate,
            });
        }
        records.push(...inWorkout.values());
    }
    return records.reverse();
}

export interface TrainingMonth {
    /** First day of the month, yyyy-MM-dd. */
    date: string;
    workouts: number;
    tonnes: number;
    runKm: number;
    records: number;
    lifts: Record<SbdLift, number>;
}

/** Totals for each month between two first-of-month dates, both included. */
export function summarizeMonths(workouts: TrainingWorkout[], records: TrainingRecord[], first: Date, last: Date): TrainingMonth[] {
    const months = new Map<string, TrainingMonth>();
    for (const month = new Date(first); month <= last; month.setMonth(month.getMonth() + 1)) {
        const date = getLocalYYYYMMDD(month);
        months.set(date.slice(0, 7), { date, workouts: 0, tonnes: 0, runKm: 0, records: 0, lifts: { squat: 0, bench: 0, deadlift: 0 } });
    }
    const monthOf = (time: string) => months.get(getLocalYYYYMMDD(new Date(time)).slice(0, 7));
    for (const workout of workouts) {
        const month = monthOf(workout.start_time);
        if (!month) continue;
        month.workouts += 1;
        for (const set of workout.sets) {
            month.tonnes += (set.weight_kg ?? 0) * (set.reps ?? 0) / 1000;
            if (isRunName(set.exercises?.name)) month.runKm += set.distance_km ?? 0;
            const lift = getSbdLift(set.exercises?.name);
            if (lift) month.lifts[lift] = Math.max(month.lifts[lift], estimateOneRepMax(set.weight_kg, set.reps) ?? 0);
        }
    }
    for (const record of records) {
        const month = monthOf(record.date);
        if (month) month.records += 1;
    }
    return [...months.values()];
}

export interface DotsMonth {
    /** First day of the month, yyyy-MM-dd. */
    date: string;
    lifts: Record<SbdLift, number>;
    total: number;
    bodyweight: number;
    points: number;
}

/** How far a weigh-in may be from the middle of the month it stands for. */
const MAX_WEIGH_IN_GAP_MS = 31 * 24 * 60 * 60 * 1000;

/** DOTS for each month with all three lifts and a weigh-in close enough to be fair, oldest first. */
export function dotsHistory(workouts: TrainingWorkout[], weighIns: WeighIn[], female: boolean): DotsMonth[] {
    if (!workouts.length || !weighIns.length) return [];
    const start = new Date(workouts[0].start_time);
    const months = summarizeMonths(workouts, [], new Date(start.getFullYear(), start.getMonth(), 1), new Date());
    return months.flatMap(({ date, lifts }) => {
        if (!lifts.squat || !lifts.bench || !lifts.deadlift) return [];
        const middle = Date.parse(`${date.slice(0, 7)}-15`);
        const gap = (item: WeighIn) => Math.abs(Date.parse(item.measured_on) - middle);
        const nearest = weighIns.reduce((best, item) => gap(item) < gap(best) ? item : best);
        if (gap(nearest) > MAX_WEIGH_IN_GAP_MS) return [];
        const total = lifts.squat + lifts.bench + lifts.deadlift;
        return [{ date, lifts, total, bodyweight: nearest.weight_kg, points: dotsPoints(total, nearest.weight_kg, female) }];
    });
}
