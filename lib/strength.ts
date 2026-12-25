export type SbdLift = "squat" | "bench" | "deadlift";

/** Above this, rep-based estimates blow up (40 kg x 30 would read as a 206 kg max). */
const MAX_ESTIMATE_REPS = 10;

const NON_BARBELL = /dumbbell|smith|machine|cable|kettlebell|band/;

/** Estimated one-rep max in kg, or null when the set can't give a sensible estimate. */
export function estimateOneRepMax(weightKg: number | null | undefined, reps: number | null | undefined): number | null {
    if (!weightKg || weightKg <= 0 || !reps || reps < 1 || reps > MAX_ESTIMATE_REPS) return null;
    return reps === 1 ? weightKg : weightKg / (1.0278 - 0.0278 * reps);
}

/** DOTS points for a squat, bench and deadlift total, with OpenPowerlifting's constants and bodyweight limits. */
export function dotsPoints(totalKg: number, bodyweightKg: number, female: boolean): number {
    const [a, b, c, d, e] = female
        ? [-0.0000010706, 0.0005158568, -0.1126655495, 13.6175032, -57.96288]
        : [-0.000001093, 0.0007391293, -0.1918759221, 24.0900756, -307.75076];
    const weight = Math.min(female ? 150 : 210, Math.max(40, bodyweightKg));
    return totalKg * 500 / ((((a * weight + b) * weight + c) * weight + d) * weight + e);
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
