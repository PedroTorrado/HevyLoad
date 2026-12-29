import AsyncStorage from "@react-native-async-storage/async-storage";
import { differenceInCalendarDays, parseISO, subDays } from "date-fns";
import { getLocalYYYYMMDD } from "./date-utils";
import { supabase } from "./supabase";

export interface HealthDay {
    day: string;
    sleep_seconds: number | null;
    resting_hr: number | null;
    battery_high: number | null;
    battery_low: number | null;
    stress: number | null;
    vo2max: number | null;
    /** Local time on the watch, without a time zone. */
    sleep_start: string | null;
    sleep_end: string | null;
    sleep_breaths: number | null;
    steps: number | null;
    moderate_minutes: number | null;
    vigorous_minutes: number | null;
    active_kcal: number | null;
    updated_at: string;
}

/** What says how rested someone is. Sleep is in hours. */
export type Measure = "sleep" | "resting_hr" | "battery";

const read: Record<Measure, (day: HealthDay) => number | null> = {
    sleep: (day) => day.sleep_seconds === null ? null : day.sleep_seconds / 3600,
    resting_hr: (day) => day.resting_hr,
    battery: (day) => day.battery_high,
};
export const measureOf = (day: HealthDay, measure: Measure) => read[measure](day);

export function median(values: number[]): number | null {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b), middle = sorted.length >> 1;
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

const USUAL_DAYS = 28, ENOUGH_DAYS = 7;

/** The middle value of the four weeks before a day, or null with less than a week of values. */
export function usual(days: HealthDay[], measure: Measure, before: string): number | null {
    const values = days
        .filter((day) => day.day < before && differenceInCalendarDays(parseISO(before), parseISO(day.day)) <= USUAL_DAYS)
        .map(read[measure])
        .filter((value) => value !== null);
    return values.length >= ENOUGH_DAYS ? median(values) : null;
}

/** The lowest and highest value of the last four weeks, that day included. */
export function recentRange(days: HealthDay[], measure: Measure, until: string) {
    const values = days
        .filter((day) => day.day <= until && differenceInCalendarDays(parseISO(until), parseISO(day.day)) <= USUAL_DAYS)
        .map(read[measure])
        .filter((value) => value !== null);
    return { low: Math.min(...values), high: Math.max(...values) };
}

/** Differences smaller than these are normal from one day to the next. */
const SMALL: Record<Measure, number> = { sleep: 0.5, resting_hr: 2, battery: 10 };
export const compareWithUsual = (measure: Measure, value: number, normal: number) =>
    Math.abs(value - normal) < SMALL[measure] ? "same" : value > normal ? "more" : "less";

export type Sign = "short_sleep" | "high_heart" | "low_battery";
export interface Recovery {
    day: HealthDay;
    /** "learning" until there is a week to compare with. */
    state: "learning" | "usual" | "watch" | "easier";
    signs: Sign[];
}

/** Compares today with what is usual for this person. A general guide, with the same limits as get_recovery in cloudflare/mcp.js. */
export function assessRecovery(days: HealthDay[], today = getLocalYYYYMMDD()): Recovery | null {
    const day = days.find((item) => item.day === today);
    if (!day || (day.sleep_seconds === null && day.resting_hr === null)) return null;
    const heart = usual(days, "resting_hr", today), sleep = usual(days, "sleep", today), hours = read.sleep(day);
    const signs: Sign[] = [];
    if (hours !== null && (hours < 6 || (sleep !== null && hours < sleep - 1.5))) signs.push("short_sleep");
    if (heart !== null && day.resting_hr !== null && day.resting_hr >= heart + 5) signs.push("high_heart");
    if (day.battery_high !== null && day.battery_high <= 50) signs.push("low_battery");
    return { day, signs, state: signs.length > 1 ? "easier" : signs.length ? "watch" : heart === null && sleep === null ? "learning" : "usual" };
}

export async function loadHealth(): Promise<HealthDay[]> {
    const { data, error } = await supabase
        .from("daily_health")
        .select("day, sleep_seconds, resting_hr, battery_high, battery_low, stress, vo2max, sleep_start, sleep_end, sleep_breaths, steps, moderate_minutes, vigorous_minutes, active_kcal, updated_at")
        .gte("day", getLocalYYYYMMDD(subDays(new Date(), 200)))
        .order("day");
    if (error) throw error;
    return data ?? [];
}

export interface RunEffort {
    id: string;
    title: string | null;
    start_time: string;
    /** Shares of the run, adding up to 1: zones 1 and 2, zone 3, zones 4 and 5. */
    easy: number;
    steady: number;
    hard: number;
}

export async function loadRunEfforts(): Promise<RunEffort[]> {
    const { data, error } = await supabase
        .from("workouts")
        .select("id, title, start_time, zones:activity_data->heartRateZones")
        .not("activity_data->heartRateZones", "is", null)
        .order("start_time", { ascending: false })
        .limit(10);
    if (error) throw error;
    return (data ?? []).flatMap(({ zones, ...run }) => {
        const seconds = zones as unknown as number[];
        const total = Array.isArray(seconds) && seconds.length === 5 ? seconds.reduce((sum, value) => sum + value, 0) : 0;
        return total > 0 ? [{ ...run, easy: (seconds[0] + seconds[1]) / total, steady: seconds[2] / total, hard: (seconds[3] + seconds[4]) / total }] : [];
    });
}

export async function deleteHealth() {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const { error } = await supabase.from("daily_health").delete().eq("user_id", user.id);
    if (error) throw error;
}

export type GarminUpdate = { status: "updated"; runs_added: number; adjustments: unknown[] } | { status: "disconnected" } | { status: "error"; reason: string } | null;

const LAST_UPDATE = "garmin-last-update", WAIT_MS = 3 * 60 * 60 * 1000;

/** Fetches what is new from Garmin, through the PC that is signed in to it. Null means that PC can't be reached. */
export async function updateFromGarmin(days: HealthDay[]): Promise<GarminUpdate> {
    // The first time brings three months. Later ones go back a few days, because Garmin still corrects those.
    // Days saved before steps were collected are fetched again.
    const newest = days.some((day) => day.steps !== null) ? days[days.length - 1].day : null;
    const count = newest ? Math.min(90, differenceInCalendarDays(new Date(), parseISO(newest)) + 7) : 90;
    const { data: { session } } = await supabase.auth.getSession();
    await AsyncStorage.setItem(LAST_UPDATE, String(Date.now()));
    try {
        const response = await fetch("/api/garmin/sync", {
            method: "POST",
            headers: { Authorization: `Bearer ${session?.access_token ?? ""}`, "Content-Type": "application/json" },
            body: JSON.stringify({ days: Math.max(1, count), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
        });
        return response.headers.get("content-type")?.includes("application/json") ? await response.json() : null;
    } catch {
        return null;
    }
}

/** True for someone who already uses this, when the last try was a few hours ago. */
export async function isUpdateDue(days: HealthDay[]) {
    return days.length > 0 && Date.now() - Number(await AsyncStorage.getItem(LAST_UPDATE) ?? 0) > WAIT_MS;
}
