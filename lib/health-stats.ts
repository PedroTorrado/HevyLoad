import { addDays, differenceInCalendarDays, format, parseISO, subDays } from "date-fns";
import { getLocalYYYYMMDD } from "./date-utils";
import { median, type HealthDay } from "./recovery";
import { supabase } from "./supabase";

/** Everything the page can average or draw. Sleep is in hours. */
export const STATS = ["sleep", "resting_hr", "battery", "stress", "vo2max", "steps", "active_minutes", "active_kcal", "breaths"] as const;
export type Stat = (typeof STATS)[number];

const read: Record<Stat, (day: HealthDay) => number | null> = {
    sleep: (day) => day.sleep_seconds === null ? null : day.sleep_seconds / 3600,
    resting_hr: (day) => day.resting_hr,
    battery: (day) => day.battery_high,
    stress: (day) => day.stress,
    vo2max: (day) => day.vo2max === null ? null : Number(day.vo2max),
    steps: (day) => day.steps,
    // Garmin and the WHO count a vigorous minute twice.
    active_minutes: (day) => day.moderate_minutes === null && day.vigorous_minutes === null ? null : (day.moderate_minutes ?? 0) + 2 * (day.vigorous_minutes ?? 0),
    active_kcal: (day) => day.active_kcal,
    breaths: (day) => day.sleep_breaths === null ? null : Number(day.sleep_breaths),
};
export const statOf = (day: HealthDay, stat: Stat) => read[stat](day);

/** These keep growing until midnight, so today would pull the average down. */
const GROWS_ALL_DAY: Stat[] = ["steps", "active_minutes", "active_kcal", "stress"];

export interface Summary {
    average: number;
    low: { value: number; day: string };
    high: { value: number; day: string };
    count: number;
    total: number;
    /** Average minus the average of the equally long period before, when both have enough days. */
    change: number | null;
}

function valuesBetween(days: HealthDay[], stat: Stat, first: string, last: string, today: string) {
    return days.flatMap((day) => {
        const value = day.day < first || day.day > last || (day.day === today && GROWS_ALL_DAY.includes(stat)) ? null : read[stat](day);
        return value === null ? [] : [{ value, day: day.day }];
    });
}
const mean = (values: { value: number }[]) => values.reduce((sum, item) => sum + item.value, 0) / values.length;

/** The last `length` days, today included. */
export function summarize(days: HealthDay[], stat: Stat, length: number, today = getLocalYYYYMMDD()): Summary | null {
    const back = (count: number) => getLocalYYYYMMDD(subDays(parseISO(today), count));
    const values = valuesBetween(days, stat, back(length - 1), today, today);
    if (!values.length) return null;
    const before = valuesBetween(days, stat, back(2 * length - 1), back(length), today);
    // Half of each period, or the comparison would be about which days the watch was worn.
    const enough = Math.ceil(length / 2);
    const sorted = [...values].sort((a, b) => a.value - b.value);
    return {
        average: mean(values), low: sorted[0], high: sorted[sorted.length - 1], count: values.length,
        total: values.reduce((sum, item) => sum + item.value, 0),
        change: values.length >= enough && before.length >= enough ? mean(values) - mean(before) : null,
    };
}

/** The middle clock time, as minutes after midnight. Counted from noon, so 23:30 and 00:30 are an hour apart. */
export function usualClock(times: (string | null)[]): number | null {
    const minutes = times.flatMap((time) => time ? [(Number(time.slice(11, 13)) * 60 + Number(time.slice(14, 16)) + 720) % 1440] : []);
    const middle = median(minutes);
    return middle === null ? null : Math.round(middle + 720) % 1440;
}

export interface Session {
    id: string;
    title: string | null;
    start_time: string;
}

export async function loadSessions(): Promise<Session[]> {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return [];
    const { data, error } = await supabase.from("workouts").select("id, title, start_time").eq("user_id", user.id)
        .gte("start_time", subDays(new Date(), 200).toISOString()).order("start_time");
    if (error) throw error;
    return data ?? [];
}

/** Titles of what was trained, by day. */
export function sessionsByDay(sessions: Session[]) {
    const days = new Map<string, string[]>();
    for (const session of sessions) {
        const day = getLocalYYYYMMDD(new Date(session.start_time));
        days.set(day, [...(days.get(day) ?? []), session.title ?? ""]);
    }
    return days;
}

export interface Pattern {
    stat: Stat;
    a: number;
    b: number;
    countA: number;
    countB: number;
}

const ENOUGH = 4;

function comparePairs(days: HealthDay[], stats: Stat[], isA: (day: HealthDay) => boolean): Pattern[] {
    // Only days with every measure, so all rows of a comparison are about the same days.
    const used = stats.filter((stat) => days.some((day) => read[stat](day) !== null));
    const complete = days.filter((day) => used.every((stat) => read[stat](day) !== null));
    return used.flatMap((stat) => {
        const groups: [number[], number[]] = [[], []];
        for (const day of complete) {
            const value = read[stat](day);
            if (value !== null) groups[isA(day) ? 0 : 1].push(value);
        }
        const [a, b] = groups;
        if (a.length < ENOUGH || b.length < ENOUGH) return [];
        const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
        return [{ stat, a: average(a), b: average(b), countA: a.length, countB: b.length }];
    });
}

/** The morning after a training day against the morning after a day without one. */
export const afterTraining = (days: HealthDay[], trained: Map<string, string[]>) =>
    comparePairs(days, ["sleep", "resting_hr", "battery"], (day) => trained.has(getLocalYYYYMMDD(subDays(parseISO(day.day), 1))));

/** The morning after a late night against the others. Late is an hour or more after the usual time. */
export function afterLateNights(days: HealthDay[]) {
    const nights = days.filter((day) => day.sleep_start);
    const normal = usualClock(nights.map((day) => day.sleep_start));
    if (normal === null) return [];
    const fromNoon = (minutes: number) => (minutes + 720) % 1440;
    return comparePairs(nights, ["sleep", "resting_hr", "battery"], (day) => fromNoon(usualClock([day.sleep_start])!) >= fromNoon(normal) + 60);
}

/** Every day of the period, with gaps where the watch said nothing. */
export function eachDay(days: HealthDay[], length: number, today = getLocalYYYYMMDD()): { day: string; data: HealthDay | null }[] {
    const known = new Map(days.map((day) => [day.day, day]));
    const oldest = days[0]?.day ?? today;
    const wanted = getLocalYYYYMMDD(subDays(parseISO(today), length - 1));
    const first = parseISO(oldest > wanted ? oldest : wanted); // no long empty stretch before the watch
    return Array.from({ length: differenceInCalendarDays(parseISO(today), first) + 1 }, (_, index) => {
        const day = format(addDays(first, index), "yyyy-MM-dd");
        return { day, data: known.get(day) ?? null };
    });
}
