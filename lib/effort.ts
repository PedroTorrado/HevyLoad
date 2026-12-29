/** How hard a planned set should be. RPE leads and the weight is a guide, so both are read from here. */
interface PlannedLift { reps?: string; load?: string; rpe?: number }

const COUNTED = /^\s*\d{1,3}(\s*[-–]\s*\d{1,3})?(\s*\/\s*(arm|side|leg|hand))?\s*$/i;
const PLAIN_WEIGHT = /^\d+(\.\d+)?(\s*[-–]\s*\d+(\.\d+)?)?\s*kg\b(?!\s*est\b)/i;
const WRITTEN_RPE = /\s*[,(]?\s*\bRPE\s*\d+(\.\d+)?(\s*[-–]\s*\d+(\.\d+)?)?\)?\s*,?\s*/gi;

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
