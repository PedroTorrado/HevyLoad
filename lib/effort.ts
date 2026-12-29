/** How hard a planned set should be. RPE leads and the weight is a guide, so both are read from here. */
interface PlannedLift { reps?: string; load?: string; rpe?: number }

const COUNTED = /^\s*\d{1,3}(\s*[-–]\s*\d{1,3})?(\s*\/\s*(arm|side|leg|hand))?\s*$/i;
const PLAIN_WEIGHT = /^\d+(\.\d+)?(\s*[-–]\s*\d+(\.\d+)?)?\s*kg\b(?!\s*est\b)/i;
const WRITTEN_RPE = /\s*[,(]?\s*\bRPE\s*\d+(\.\d+)?(\s*[-–]\s*\d+(\.\d+)?)?\)?\s*,?\s*/gi;

/** What a set takes of a max, by the reps that were possible. The same table is in the database, as plan_rep_share. */
const SHARES = [100, 95.5, 92.2, 89.2, 86.3, 83.7, 81.1, 78.6, 76.2, 73.9, 70.7, 68];

/** The share of a max for so many reps at an RPE, such as 0.863 for 3 at RPE 8. Null above 12 possible reps, where the table stops being reliable. */
export function shareOfMax(reps: number, rpe = 10): number | null {
    const possible = reps + 10 - rpe, whole = Math.floor(possible);
    if (!(possible >= 1 && possible <= 12)) return null;
    return (SHARES[whole - 1] + ((SHARES[whole] ?? 0) - SHARES[whole - 1]) * (possible - whole)) / 100;
}

/** The weight that a max gives for a planned set, rounded down to 2.5 kg. Null when the planned weight already fits it, or when there is
 *  nothing to compare. A weight with a condition, such as "150 kg, no straps", is light or heavy on purpose. */
export function betterLoad({ reps, load, rpe }: PlannedLift, max: number): number | null {
    const weights = PLAIN_WEIGHT.test(load ?? "") && /kg\s*$/i.test(load as string) ? (load as string).match(/\d+(\.\d+)?/g)?.map(Number) : null;
    const most = COUNTED.test(reps ?? "") ? (reps as string).match(/\d+/g)?.slice(0, /[-–]/.test(reps as string) ? 2 : 1).pop() : null;
    if (!weights || !most || typeof rpe !== "number") return null;
    const share = shareOfMax(Number(most), rpe);
    if (!share || (max * share >= weights[0] * 0.96 && max * share <= weights[weights.length - 1] * 1.04)) return null;
    return Math.floor(max * share / 2.5) * 2.5;
}

/** Reps in reserve for a target RPE: 8 is "2", 7.5 is "2–3". Only for sets counted in reps, not metres or minutes. */
export function repsInReserve({ reps, rpe }: PlannedLift): string | null {
    if (typeof rpe !== "number" || rpe < 5 || rpe > 10 || !COUNTED.test(reps ?? "")) return null;
    const left = 10 - rpe;
    return Number.isInteger(left) ? String(left) : `${Math.floor(left)}–${Math.ceil(left)}`;
}

/** The load without the RPE written in it, which is shown next to it. `isGuide` when it is a plain weight that the RPE overrules. */
export function guideLoad({ load, rpe }: PlannedLift): { text: string; isGuide: boolean } {
    if (!load || typeof rpe !== "number") return { text: load ?? "", isGuide: false };
    const text = load.replace(WRITTEN_RPE, (match, _a, _b, _c, offset: number) => offset > 0 && offset + match.length < load.length ? ", " : "").trim();
    return { text: text.charAt(0).toUpperCase() + text.slice(1), isGuide: PLAIN_WEIGHT.test(text) };
}
