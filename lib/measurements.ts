import { isValid, parse } from "date-fns";
import { getLocalYYYYMMDD } from "./date-utils";
import { supabase } from "./supabase";

const LENGTHS = ["neck", "shoulder", "chest", "left_bicep", "right_bicep", "left_forearm", "right_forearm", "abdomen", "waist", "hips", "left_thigh", "right_thigh", "left_calf", "right_calf"];
const DATE_FORMATS = ["d MMM yyyy, HH:mm", "MMM d, yyyy, h:mm a", "MMM d, yyyy, HH:mm", "yyyy-MM-dd HH:mm:ss", "yyyy-MM-dd"];

/** File column to database column, with what to multiply by to get kilos or centimetres. */
const COLUMNS: Record<string, { name: string; times: number }> = {
    weight_kg: { name: "weight_kg", times: 1 },
    weight_lbs: { name: "weight_kg", times: 0.45359237 },
    fat_percent: { name: "fat_percent", times: 1 },
    ...Object.fromEntries(LENGTHS.flatMap((part) => [
        [`${part}_cm`, { name: `${part}_cm`, times: 1 }],
        [`${part}_in`, { name: `${part}_cm`, times: 2.54 }],
    ])),
};

export type Measurement = { measured_on: string } & Record<string, string | number>;

export interface WeighIn {
    measured_on: string;
    weight_kg: number;
}

function parseDay(text: string): string | null {
    for (const format of DATE_FORMATS) {
        const date = parse(text.trim(), format, new Date());
        if (isValid(date)) return getLocalYYYYMMDD(date);
    }
    return null;
}

/** Reads Hevy's measurements export, one entry per day. Returns null when the file is something else. */
export function readMeasurements(rows: string[][]): { days: Measurement[]; skipped: number } | null {
    const header = (rows[0] ?? []).map((column) => column.replace(/^\uFEFF/, "").trim().toLowerCase());
    const dateIndex = header.indexOf("date");
    if (dateIndex < 0 || !header.some((column) => COLUMNS[column]) || header.some((column) => column.includes("exercise"))) return null;

    const days = new Map<string, Measurement>();
    let skipped = 0;
    for (const row of rows.slice(1)) {
        const day = parseDay(row[dateIndex] ?? "");
        const values: Record<string, number> = {};
        header.forEach((column, index) => {
            const target = COLUMNS[column];
            const value = Number((row[index] ?? "").replace(",", "."));
            if (target && value > 0 && value < 1000) values[target.name] = Math.round(value * target.times * 100) / 100;
        });
        if (!day || !Object.keys(values).length) skipped += 1;
        else days.set(day, { ...days.get(day), ...values, measured_on: day });
    }
    return { days: [...days.values()], skipped };
}

/** Saves measurements by day, then makes the newest weigh-in the profile's weight. Blank cells never erase saved values. */
export async function saveMeasurements(userId: string, days: Measurement[]): Promise<{ added: number; latest: WeighIn | null }> {
    const count = async () => {
        const { count: total, error } = await supabase.from("body_measurements").select("id", { count: "exact", head: true }).eq("user_id", userId);
        if (error) throw error;
        return total ?? 0;
    };
    const before = await count();

    // Rows saved together must have the same columns.
    const groups = new Map<string, Measurement[]>();
    for (const day of days) {
        const key = Object.keys(day).sort().join();
        groups.set(key, [...(groups.get(key) ?? []), day]);
    }
    for (const group of groups.values()) {
        for (let from = 0; from < group.length; from += 500) {
            const { error } = await supabase
                .from("body_measurements")
                .upsert(group.slice(from, from + 500).map((day) => ({ ...day, user_id: userId })), { onConflict: "user_id,measured_on" });
            if (error) throw error;
        }
    }

    const added = await count() - before;
    const latest = (await loadWeighIns(userId, 1))[0] ?? null;
    if (latest) {
        const { error } = await supabase.from("profiles").update({ bodyweight: latest.weight_kg }).eq("id", userId);
        if (error) throw error;
    }
    return { added, latest };
}

/** The most recent weigh-ins, oldest first. */
export async function loadWeighIns(userId: string, limit = 1000): Promise<WeighIn[]> {
    const { data, error } = await supabase
        .from("body_measurements")
        .select("measured_on, weight_kg")
        .eq("user_id", userId)
        .not("weight_kg", "is", null)
        .order("measured_on", { ascending: false })
        .limit(limit);
    if (error) throw error;
    return (data ?? []).map((row) => ({ measured_on: row.measured_on, weight_kg: Number(row.weight_kg) })).reverse();
}
