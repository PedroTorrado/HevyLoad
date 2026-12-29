import { addDays, parseISO, startOfWeek } from "date-fns";
import { getLocalYYYYMMDD } from "./date-utils";
import { findRecords, isRunName, type TrainingSet, type TrainingWorkout } from "./training";

/** A treadmill set without a distance is a walking warm-up, not a run. */
const isRunSet = (set: TrainingSet) => isRunName(set.exercises?.name) && ((set.distance_km ?? 0) > 0 || !/treadmill|passadeira/i.test(set.exercises?.name ?? ""));

/** Minutes of a workout, split into running and everything else. */
export function workoutMinutes(workout: TrainingWorkout): { run: number; other: number } {
    const runs = workout.sets.filter(isRunSet);
    const ran = runs.reduce((sum, set) => sum + (set.duration_s ?? 0), 0) / 60;
    const lasted = workout.end_time ? Math.max(0, (Date.parse(workout.end_time) - Date.parse(workout.start_time)) / 60000) : ran;
    const run = runs.length && runs.length === workout.sets.length ? lasted : Math.min(lasted, ran);
    return { run, other: lasted - run };
}

/** What a few workouts add up to. */
export function addUpWorkouts(workouts: TrainingWorkout[]) {
    const sum = { workouts: workouts.length, run: 0, other: 0, km: 0, tonnes: 0 };
    for (const workout of workouts) {
        const { run, other } = workoutMinutes(workout);
        sum.run += run;
        sum.other += other;
        for (const set of workout.sets) {
            sum.tonnes += (set.weight_kg ?? 0) * (set.reps ?? 0) / 1000;
            if (isRunSet(set)) sum.km += set.distance_km ?? 0;
        }
    }
    return sum;
}

/** "45 min" or "1 h 05". */
export function hoursText(minutes: number) {
    const total = Math.round(minutes);
    return total < 60 ? `${total} min` : `${Math.floor(total / 60)} h ${String(total % 60).padStart(2, "0")}`;
}

/** Minutes, split into running and everything else. */
interface Minutes { run: number; other: number }

export interface YearMonth extends Minutes {
    /** First day of the month, yyyy-MM-dd. */
    date: string;
    tonnes: number;
    km: number;
    records: number;
}

/** A week from Monday, cut off where the year starts or ends. */
export interface YearWeek extends Minutes {
    first: string;
    last: string;
}

export interface YearStats {
    workouts: number;
    days: number;
    minutes: number;
    runMinutes: number;
    runKm: number;
    tonnes: number;
    records: number;
    months: YearMonth[];
    weeks: YearWeek[];
    /** Workouts so far on each day of the year, up to today. */
    running: number[];
    /** The same for the whole year before. Null when that year has none. */
    runningBefore: number[] | null;
    /** Most days in a row with training. */
    streak: { days: number; first: string; last: string };
    bestWeek: { monday: string; minutes: number; days: Minutes[] };
    longest: { id: string; title: string | null; date: string; minutes: number };
    longestRun: { id: string; date: string; km: number } | null;
    /** Workouts on each day of the week, from Monday. */
    weekdays: number[];
    /** Workouts the year before, up to the same day of the year when this one isn't over. Null when that year has none. */
    before: number | null;
}

export const trainingYears = (workouts: TrainingWorkout[]) => [...new Set(workouts.map((workout) => new Date(workout.start_time).getFullYear()))].sort((a, b) => b - a);

/** Everything the Year page says, or null for a year without workouts. */
export function summarizeYear(all: TrainingWorkout[], year: number, today = getLocalYYYYMMDD()): YearStats | null {
    const dayOf = (workout: { start_time: string }) => getLocalYYYYMMDD(new Date(workout.start_time));
    const workouts = all.filter((workout) => dayOf(workout).startsWith(`${year}-`));
    if (!workouts.length) return null;

    const months: YearMonth[] = Array.from({ length: 12 }, (_, index) => ({ date: `${year}-${String(index + 1).padStart(2, "0")}-01`, run: 0, other: 0, tonnes: 0, km: 0, records: 0 }));
    const perDay = new Map<string, Minutes>();
    const weekdays = [0, 0, 0, 0, 0, 0, 0];
    let longest = { id: "", title: null as string | null, date: "", minutes: -1 };
    let longestRun: YearStats["longestRun"] = null;
    for (const workout of workouts) {
        const day = dayOf(workout);
        const { run, other } = workoutMinutes(workout);
        const month = months[Number(day.slice(5, 7)) - 1];
        month.run += run;
        month.other += other;
        const before = perDay.get(day) ?? { run: 0, other: 0 };
        perDay.set(day, { run: before.run + run, other: before.other + other });
        weekdays[(parseISO(day).getDay() + 6) % 7] += 1;
        if (run + other > longest.minutes) longest = { id: workout.id, title: workout.title, date: day, minutes: run + other };
        let km = 0;
        for (const set of workout.sets) {
            month.tonnes += (set.weight_kg ?? 0) * (set.reps ?? 0) / 1000;
            if (isRunSet(set)) km += set.distance_km ?? 0;
        }
        month.km += km;
        if (km > (longestRun?.km ?? 0)) longestRun = { id: workout.id, date: day, km };
    }

    const days = [...new Set(workouts.map(dayOf))].sort();
    let streak = { days: 1, first: days[0], last: days[0] };
    let current = streak;
    for (const day of days.slice(1)) {
        current = getLocalYYYYMMDD(addDays(parseISO(current.last), 1)) === day ? { days: current.days + 1, first: current.first, last: day } : { days: 1, first: day, last: day };
        if (current.days > streak.days) streak = current;
    }

    const records = findRecords(all).map((record) => dayOf({ start_time: record.date })).filter((day) => day.startsWith(`${year}-`));
    for (const day of records) months[Number(day.slice(5, 7)) - 1].records += 1;

    const none = { run: 0, other: 0 };
    const weeks: YearWeek[] = [];
    let bestWeek = { monday: "", minutes: -1, days: [] as Minutes[] };
    for (let monday = startOfWeek(new Date(year, 0, 1), { weekStartsOn: 1 }); monday.getFullYear() <= year; monday = addDays(monday, 7)) {
        const dates = Array.from({ length: 7 }, (_, index) => getLocalYYYYMMDD(addDays(monday, index)));
        const inYear = dates.filter((date) => date.startsWith(`${year}-`));
        const minutes = dates.map((date) => perDay.get(date) ?? none);
        const run = minutes.reduce((sum, item) => sum + item.run, 0), other = minutes.reduce((sum, item) => sum + item.other, 0);
        weeks.push({ first: inYear[0], last: inYear[inYear.length - 1], run, other });
        if (run + other > bestWeek.minutes) bestWeek = { monday: inYear[0], minutes: run + other, days: minutes };
    }

    /** Workouts added up day by day, from 1 January to the given day. */
    const addUp = (list: TrainingWorkout[], first: Date, last: string) => {
        const counts = new Map<string, number>();
        for (const workout of list) counts.set(dayOf(workout), (counts.get(dayOf(workout)) ?? 0) + 1);
        const line: number[] = [];
        for (let date = first, sum = 0; getLocalYYYYMMDD(date) <= last; date = addDays(date, 1)) line.push(sum += counts.get(getLocalYYYYMMDD(date)) ?? 0);
        return line;
    };
    const until = today.startsWith(`${year}-`) ? today.slice(5) : "12-31";
    const before = all.filter((workout) => dayOf(workout).startsWith(`${year - 1}-`));
    return {
        workouts: workouts.length,
        days: days.length,
        minutes: months.reduce((sum, month) => sum + month.run + month.other, 0),
        runMinutes: months.reduce((sum, month) => sum + month.run, 0),
        runKm: months.reduce((sum, month) => sum + month.km, 0),
        tonnes: months.reduce((sum, month) => sum + month.tonnes, 0),
        records: records.length,
        months, weeks, weekdays, streak, bestWeek, longest, longestRun,
        running: addUp(workouts, new Date(year, 0, 1), `${year}-${until}`),
        runningBefore: before.length ? addUp(before, new Date(year - 1, 0, 1), `${year - 1}-12-31`) : null,
        before: before.length ? before.filter((workout) => dayOf(workout).slice(5) <= until).length : null,
    };
}
