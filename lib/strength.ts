export type SbdLift = "squat" | "bench" | "deadlift";

/** Above this, rep-based estimates blow up (40 kg x 30 would read as a 206 kg max). */
const MAX_ESTIMATE_REPS = 10;

const NON_BARBELL = /dumbbell|smith|machine|cable|kettlebell|band/;

/** Estimated one-rep max in kg, or null when the set can't give a sensible estimate. */
export function estimateOneRepMax(weightKg: number | null | undefined, reps: number | null | undefined): number | null {
    if (!weightKg || weightKg <= 0 || !reps || reps < 1 || reps > MAX_ESTIMATE_REPS) return null;
    return reps === 1 ? weightKg : weightKg / (1.0278 - 0.0278 * reps);
}

/** Which competition lift an exercise counts towards, if any. */
export function getSbdLift(exerciseName: string | null | undefined): SbdLift | null {
    const name = exerciseName?.toLowerCase() ?? "";
    if (NON_BARBELL.test(name)) return null;
    if (name.includes("squat") && !name.includes("jump") && !name.includes("hack")) return "squat";
    if (name.includes("bench press")) return "bench";
    if (name.includes("deadlift") && !name.includes("romanian") && !name.includes("rdl")) return "deadlift";
    return null;
}
