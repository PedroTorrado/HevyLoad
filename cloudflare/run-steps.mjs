// The structured steps of a run (details.run_steps): checking them, describing them in a sentence, and building the Garmin workout.
// Used by the connector (mcp.js), the app and the Garmin service, so all three always agree.
//   { type: "warmup" | "run" | "recovery" | "walk" | "cooldown", duration_s or distance_m, pace_s_per_km?: [fast, slow] }
//   { type: "repeat", count, steps }
const KINDS = ["warmup", "run", "recovery", "walk", "cooldown"];

const whole = (value, low, high) => Number.isInteger(value) && value >= low && value <= high;
function only(step, allowed) {
    const extra = Object.keys(step).find((key) => !allowed.includes(key));
    if (extra) throw new Error(`a ${step.type} step can't have "${extra}"`);
}

function checkStep(step, inside) {
    if (!step || typeof step !== "object" || Array.isArray(step)) throw new Error("every step must be an object");
    if (step.type === "repeat") {
        if (inside) throw new Error("a repeat can't hold another repeat");
        only(step, ["type", "count", "steps"]);
        if (!whole(step.count, 2, 50)) throw new Error("count must be a whole number from 2 to 50");
        return { type: "repeat", count: step.count, steps: checkList(step.steps, 10, true) };
    }
    if (!KINDS.includes(step.type)) throw new Error(`type must be ${KINDS.join(", ")} or repeat`);
    only(step, ["type", "duration_s", "distance_m", "pace_s_per_km"]);
    const { type, duration_s: seconds, distance_m: metres, pace_s_per_km: pace } = step;
    if ((seconds === undefined) === (metres === undefined)) throw new Error("a step needs either duration_s or distance_m, not both");
    if (seconds !== undefined && !whole(seconds, 5, 21600)) throw new Error("duration_s must be a whole number from 5 to 21600");
    if (metres !== undefined && !whole(metres, 50, 100000)) throw new Error("distance_m must be a whole number from 50 to 100000");
    if (pace !== undefined && !(Array.isArray(pace) && pace.length === 2 && pace.every((value) => whole(value, 120, 1200)) && pace[0] < pace[1])) {
        throw new Error("pace_s_per_km must be [fast, slow] in seconds, such as [305, 315]");
    }
    return { type, ...(seconds === undefined ? { distance_m: metres } : { duration_s: seconds }), ...(pace && { pace_s_per_km: [...pace] }) };
}

function checkList(steps, most, inside) {
    if (!Array.isArray(steps) || !steps.length || steps.length > most) throw new Error(`steps must be a list of 1 to ${most}`);
    return steps.map((step) => checkStep(step, inside));
}

/** A clean copy of the steps. Throws an Error that says what is wrong with them. */
export const checkSteps = (steps) => checkList(steps, 30, false);

/** The steps were written for another pace, time or distance than the session has now. The database keeps run_steps_for. */
export function areStepsOutdated(details) {
    const made = details?.run_steps_for;
    return Boolean(details?.run_steps && made) && ["pace", "distance_km", "duration_minutes"].some((key) => (made[key] ?? null) !== (details[key] ?? null));
}

/** Why a session can't go to Garmin, or null when it can: "status", "past", "mode", "steps" or "outdated". */
export function sendProblem(session, now = Date.now()) {
    if (session.status !== "planned") return "status";
    if (session.session_date < new Date(now - 12 * 36e5).toISOString().slice(0, 10)) return "past"; // over everywhere on Earth
    if (session.mode !== "running") return "mode";
    if (!session.details?.run_steps) return "steps";
    try { checkSteps(session.details.run_steps); } catch { return "steps"; }
    return areStepsOutdated(session.details) ? "outdated" : null;
}

/** Changes whenever what Garmin would get changes. It proves that what is sent is what the person saw. */
export function fingerprint(session) {
    const text = JSON.stringify([session.title, session.session_date, checkSteps(session.details.run_steps)]);
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) {
        a = Math.imul(a ^ text.charCodeAt(i), 2654435761);
        b = Math.imul(b ^ text.charCodeAt(i), 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36).padStart(11, "0");
}

const WORDS = {
    en: { warmup: "warm-up", run: "run", recovery: "easy", walk: "walk", cooldown: "cool-down", at: "at", total: "In total" },
    pt: { warmup: "de aquecimento", run: "de corrida", recovery: "de recuperação", walk: "a andar", cooldown: "de retorno à calma", at: "a", total: "No total" },
};
const wordsOf = (language) => WORDS[String(language).slice(0, 2)] ?? WORDS.en;
const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

function amount({ duration_s: seconds, distance_m: metres }, language) {
    if (metres !== undefined) return metres < 1000 ? `${metres} m` : `${(metres / 1000).toLocaleString(language, { maximumFractionDigits: 2 })} km`;
    const minutes = Math.floor(seconds / 60), rest = seconds % 60;
    return [minutes ? `${minutes} min` : "", rest ? `${rest} s` : ""].filter(Boolean).join(" ");
}

/** "2 min run at 5:05-5:15/km" */
export function describeStep(step, language = "en") {
    const words = wordsOf(language), pace = step.pace_s_per_km;
    return `${amount(step, language)} ${words[step.type]}${pace ? ` ${words.at} ${clock(pace[0])}-${clock(pace[1])}/km` : ""}`;
}

/** "10 min warm-up, 6 × (2 min run at 5:05-5:15/km, 2 min easy), 10 min cool-down. In total: 44 min." */
export function describeSteps(steps, language = "en") {
    let seconds = 0, metres = 0;
    const add = (step, times) => { seconds += (step.duration_s ?? 0) * times; metres += (step.distance_m ?? 0) * times; };
    const parts = steps.map((step) => {
        if (step.type !== "repeat") { add(step, 1); return describeStep(step, language); }
        for (const inner of step.steps) add(inner, step.count);
        return `${step.count} × (${step.steps.map((inner) => describeStep(inner, language)).join(", ")})`;
    });
    const total = [seconds ? amount({ duration_s: seconds }, language) : "", metres ? amount({ distance_m: metres }, language) : ""].filter(Boolean).join(" + ");
    return `${parts.join(", ")}.${steps.length > 1 || steps[0].type === "repeat" ? ` ${wordsOf(language).total}: ${total}.` : ""}`;
}

const SPORT = { sportTypeId: 1, sportTypeKey: "running", displayOrder: 1 };
const TYPES = { warmup: [1, "warmup"], cooldown: [2, "cooldown"], run: [3, "interval"], recovery: [4, "recovery"], walk: [4, "recovery"] }; // Garmin has no walking step.

/** The workout as Garmin Connect stores it. No notes: Garmin's app showed those in place of the steps. */
export function toGarminWorkout(session) {
    let order = 0, group = 0, estimate = 0;
    const convert = (step, times, child) => {
        const stepOrder = ++order;
        if (step.type === "repeat") {
            const childStepId = ++group;
            return {
                type: "RepeatGroupDTO", stepOrder, childStepId, numberOfIterations: step.count, smartRepeat: false,
                stepType: { stepTypeId: 6, stepTypeKey: "repeat", displayOrder: 6 },
                endCondition: { conditionTypeId: 7, conditionTypeKey: "iterations", displayOrder: 7, displayable: false }, endConditionValue: step.count,
                workoutSteps: step.steps.map((inner) => convert(inner, step.count, childStepId)),
            };
        }
        const [id, key] = TYPES[step.type], pace = step.pace_s_per_km, timed = step.duration_s !== undefined;
        estimate += times * (timed ? step.duration_s : (step.distance_m / 1000) * (pace ? (pace[0] + pace[1]) / 2 : 360));
        return {
            type: "ExecutableStepDTO", stepOrder, ...(child && { childStepId: child }),
            stepType: { stepTypeId: id, stepTypeKey: key, displayOrder: id },
            endCondition: timed ? { conditionTypeId: 2, conditionTypeKey: "time", displayOrder: 2, displayable: true } : { conditionTypeId: 3, conditionTypeKey: "distance", displayOrder: 3, displayable: true },
            endConditionValue: timed ? step.duration_s : step.distance_m,
            // Garmin wants metres per second, the slower one first.
            ...(pace ? { targetType: { workoutTargetTypeId: 6, workoutTargetTypeKey: "pace.zone", displayOrder: 6 }, targetValueOne: 1000 / pace[1], targetValueTwo: 1000 / pace[0] }
                : { targetType: { workoutTargetTypeId: 1, workoutTargetTypeKey: "no.target", displayOrder: 1 } }),
        };
    };
    const workoutSteps = checkSteps(session.details.run_steps).map((step) => convert(step, 1));
    return { workoutName: session.title.slice(0, 80), sportType: SPORT, estimatedDurationInSecs: Math.round(estimate), workoutSegments: [{ segmentOrder: 1, sportType: SPORT, workoutSteps }] };
}
