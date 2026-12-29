import type { PlanSession } from "./plan";

export type RunType = "easy" | "run_walk" | "long" | "intervals" | "race_pace" | "test" | "race" | "shakeout";

export interface RunKind {
    type: RunType;
    /** Usual effort for this type, 1 to 10. */
    effort: number;
    /** A planned lighter version. */
    lighter: boolean;
    strides: boolean;
}

const EFFORT: Record<RunType, number> = { shakeout: 2, easy: 3, run_walk: 3, long: 3, intervals: 8, race_pace: 8, test: 9, race: 9 };
/** "6 x 2 min", "5 x 1 km" */
const REPS = /\d+\s*[x×]\s*[\d.,]+\s*(min|km|m|s)\b/i;

/** What type of run a session is, from the words in the plan. Null when it isn't a run or the plan doesn't say. */
export function runKind(session: Pick<PlanSession, "mode" | "title" | "details">): RunKind | null {
    if (session.mode !== "running") return null;
    const { title } = session;
    const pace = session.details?.pace ?? "", notes = session.details?.notes ?? "";
    const type = ((): RunType | null => {
        if (/shake-?out/i.test(title)) return "shakeout";
        if (/time trial|benchmark/i.test(title)) return "test";
        if (/race[- ]pace/i.test(title)) return "race_pace";
        if (/\brace\b(?!\s+week)/i.test(title)) return "race";
        // The pace says more than the title: "Run Intervals" at "easy 30 min" is an easy run.
        if (/^\s*easy\b/i.test(pace) && !REPS.test(pace)) return "easy";
        if (/interval|speed/i.test(title) || REPS.test(pace)) return "intervals";
        if (/run\s*\/\s*walk/i.test(title)) return "run_walk";
        if (/\blong\b/i.test(title)) return "long";
        if (/\beasy\b|zone 2/i.test(`${title} ${pace}`)) return "easy";
        return null;
    })();
    if (!type) return null;
    const lighter = /deload/i.test(title);
    const softened = lighter || /easy-moderate/i.test(pace);
    return { type, lighter, effort: softened ? Math.min(5, EFFORT[type]) : EFFORT[type], strides: /\bstrides?\b/i.test(`${title} ${notes}`) };
}
