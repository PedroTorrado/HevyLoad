/** A workout read from a file. */
export interface FileWorkout { title: string; start_time: Date; sets: { exercise_title: string }[] }
export interface SavedWorkout { id: string; title: string | null; start_time: string }

const RUN = /run|jog|treadmill|corrida|correr|carrera|passadeira|laufen|corsa/i; // as in training.ts
const minuteOf = (time: string | Date) => Math.floor(new Date(time).getTime() / 60_000);
const dayOf = (time: string | Date) => new Date(time).toISOString().slice(0, 10);

/**
 * Which workouts of a file are saved already. Times are compared by the minute, because Hevy's file leaves the seconds out.
 * A run from Strava is also the closest run saved that day, which another app may have started a little earlier or later.
 */
export function matchSaved<T extends FileWorkout, S extends SavedWorkout>(file: T[], saved: S[], strava: boolean): Map<T, S> {
    const byMinute = new Map(saved.map((workout) => [minuteOf(workout.start_time), workout]));
    const matches = new Map<T, S>();
    for (const workout of file) {
        const exact = byMinute.get(minuteOf(workout.start_time));
        if (exact) matches.set(workout, exact);
    }
    if (!strava) return matches;
    const used = new Set([...matches.values()].map((workout) => workout.id));
    const gap = (a: S, b: T) => Math.abs(Date.parse(a.start_time) - b.start_time.getTime());
    for (const workout of file) {
        if (matches.has(workout)) continue;
        const [closest] = saved
            .filter((other) => !used.has(other.id) && RUN.test(other.title ?? "") && dayOf(other.start_time) === dayOf(workout.start_time))
            .sort((a, b) => gap(a, workout) - gap(b, workout));
        if (!closest) continue;
        used.add(closest.id);
        matches.set(workout, closest);
    }
    return matches;
}
