/** What a plan works towards: a race, a competition, a test day. */
export interface PlanEvent {
    name: string;
    date: string;
    location?: string | null;
    category?: string | null;
    /** In the person's own words. A time, like "1:10:00", also gives a race_time goal. */
    target?: string | null;
}

const isDate = (value: unknown) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const isText = (value: unknown) => value === undefined || value === null || typeof value === "string";

/** The events of a plan file: a list called "events", or the single "event" of older files. Null when one of them isn't right. */
export function readEvents(plan: { events?: unknown; event?: unknown }): PlanEvent[] | null {
    const list = plan.events ?? (plan.event ? [plan.event] : []);
    if (!Array.isArray(list)) return null;
    const events: PlanEvent[] = [];
    for (const item of list) {
        if (typeof item?.name !== "string" || !item.name.trim() || !isDate(item.date) || ![item.location, item.category, item.target].every(isText)) return null;
        const event: PlanEvent = { name: item.name.trim(), date: item.date };
        for (const key of ["location", "category", "target"] as const) if (item[key]?.trim()) event[key] = item[key].trim();
        events.push(event);
    }
    return events;
}

/** The events still to come, nearest first, with the days left. An event today has 0. */
export function upcomingEvents<T extends PlanEvent>(events: T[], today: string): (T & { days: number })[] {
    return events.map((event) => ({ ...event, days: Math.round((Date.parse(event.date) - Date.parse(today)) / 864e5) }))
        .filter((event) => event.days >= 0).sort((a, b) => a.days - b.days || a.name.localeCompare(b.name));
}
