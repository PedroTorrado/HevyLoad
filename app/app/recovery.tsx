import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useMemo, useRef, useState } from "react";
import { Ionicons } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../../components/text";
import { DayBars } from "../../components/day-bars";
import { Change, NightBars, Spark } from "../../components/glance";
import { LineChart } from "../../components/line-chart";
import { hasUsual, MeasureBadge, MEASURES, MeasureToday, RecoveryGauges, STATE_ICONS, useStatText } from "../../components/recovery-parts";
import { Board, Button, Choices, Figures, Loading, Notice, Panel, Screen, Section, TextLink, type, useDateText } from "../../components/ui";
import { MiniBars, Tile, Tiles } from "../../components/year-graphs";
import { getLocalYYYYMMDD } from "../../lib/date-utils";
import { afterLateNights, afterTraining, eachDay, loadSessions, sessionsByDay, STATS, statOf, summarize, usualClock, type Pattern, type Session, type Stat } from "../../lib/health-stats";
import { loadPlan } from "../../lib/plan";
import { assessRecovery, deleteHealth, isUpdateDue, loadHealth, loadRunEfforts, updateFromGarmin, type HealthDay, type RunEffort } from "../../lib/recovery";
import { useThemeColor } from "../../lib/theme";

const PERIODS = [7, 28, 90] as const;
/** The general advice for adults, in minutes a week. */
const WEEK_GOAL = 150;
/** How each measure is drawn, and whether more of it is better. */
const LOOKS: Record<Stat, { kind: "bars" | "line" | "range"; better: "more" | "less" | null }> = {
    sleep: { kind: "bars", better: "more" },
    resting_hr: { kind: "line", better: "less" },
    battery: { kind: "range", better: "more" },
    stress: { kind: "bars", better: "less" },
    vo2max: { kind: "line", better: "more" },
    steps: { kind: "bars", better: "more" },
    active_minutes: { kind: "bars", better: "more" },
    active_kcal: { kind: "bars", better: null },
    breaths: { kind: "line", better: null },
};

/** At most 30 values, so three months still fit in a small picture. */
function squeeze(values: (number | null)[]) {
    const size = Math.ceil(values.length / 30);
    return Array.from({ length: Math.ceil(values.length / size) }, (_, index) => {
        const group = values.slice(index * size, (index + 1) * size).filter((value) => value !== null);
        return group.length ? group.reduce((sum, value) => sum + value, 0) / group.length : null;
    });
}

/** One run as easy, steady and hard parts: the harder the part, the stronger the colour. */
function EffortBar({ run }: { run: RunEffort }) {
    const router = useRouter();
    const { t } = useTranslation();
    const colors = useThemeColor();
    const dateText = useDateText();
    const parts = ([["easy", 0.3], ["steady", 0.6], ["hard", 1]] as const).map(([key, opacity]) => ({ key, opacity, share: run[key] }));
    const easy = Math.round(run.easy * 100), hard = Math.round(run.hard * 100);
    const percent = { easy, steady: 100 - easy - hard, hard }; // so they add up to 100
    const text = parts.map((part) => t(`app.recovery.${part.key}`, { percent: percent[part.key] })).join(", ");
    return (
        <Pressable accessibilityRole="button" accessibilityLabel={`${run.title ?? ""}, ${dateText(run.start_time, "d MMMM")}. ${text}`} onPress={() => router.push(`/app/workout/${run.id}` as any)} style={({ pressed }) => [styles.run, { opacity: pressed ? 0.6 : 1 }]}>
            <Text style={[type.small, styles.runDay, { color: colors.secondaryText }]}>{dateText(run.start_time, "d MMM")}</Text>
            <View style={styles.effort}>
                {parts.filter((part) => part.share > 0.005).map((part) => <View key={part.key} style={{ flex: part.share, borderRadius: 4, backgroundColor: colors.run, opacity: part.opacity }} />)}
            </View>
        </Pressable>
    );
}

/** A chart of one measure, with the picked day and what was trained on it read out above. */
function StatChart({ days, stat, length, kind, trained }: { days: HealthDay[]; stat: Stat; length: number; kind: "bars" | "line" | "range"; trained: Map<string, string[]> }) {
    const { t, i18n } = useTranslation();
    const colors = useThemeColor();
    const dateText = useDateText();
    const say = useStatText();
    const [picked, setPicked] = useState("");
    const all = eachDay(days, length);
    const known = all.flatMap(({ day, data }) => {
        const value = data && statOf(data, stat);
        return value === null || value === undefined ? [] : [{ day, value, low: data?.battery_low ?? 0 }];
    });
    const chosen = known.find((item) => item.day === picked) ?? known[known.length - 1];
    if (!chosen) return <Text style={[type.body, { color: colors.secondaryText }]}>{t("app.recovery.no_values")}</Text>;
    const summary = summarize(days, stat, length);
    const color = colors[MEASURES[stat].about];
    const label = t("app.recovery.chart", { measure: t(`app.recovery.stat.${stat}`), count: known.length });
    const points = known.map((item) => ({ id: item.day, date: item.day, value: item.value, record: false }));
    return (
        <View>
            <View style={styles.reading}>
                <MeasureBadge stat={stat} size={46} />
                <View style={{ flex: 1 }}>
                    <Text style={[type.figure, { color: colors.text }]}>{kind === "range" ? t("app.recovery.from_to", { low: chosen.low, high: chosen.value }) : say(stat, chosen.value)}</Text>
                    <Text style={[type.small, { color: colors.secondaryText }]}>{[dateText(chosen.day, "EEEE d MMMM"), ...(trained.get(chosen.day) ?? []).map((title) => title || t("app.history.default_title"))].join(", ")}</Text>
                </View>
            </View>
            {kind === "line" ? (
                <LineChart color={color} filled points={points} selected={points.find((point) => point.id === chosen.day)!} onSelect={(point) => setPicked(point.id)} label={label} />
            ) : (
                <DayBars
                    color={color}
                    bars={all.map(({ day }) => { const item = known.find((entry) => entry.day === day); return { day, from: kind === "range" && item ? item.low : 0, to: item?.value ?? null }; })}
                    selected={chosen.day}
                    onSelect={setPicked}
                    label={label}
                    average={kind === "bars" ? summary?.average : undefined}
                    tick={(value) => value.toLocaleString(i18n.language)}
                />
            )}
            {summary ? (
                <View style={{ marginTop: 14 }}>
                    <Figures items={[{ label: t("app.recovery.lowest"), value: say(stat, summary.low.value) }, { label: t("app.recovery.average"), value: say(stat, summary.average) }, { label: t("app.recovery.highest"), value: say(stat, summary.high.value) }]} small />
                </View>
            ) : null}
        </View>
    );
}

/** Two averages as bars, such as after training days and after rest days. */
function PatternBars({ title, a, b, patterns }: { title: string; a: string; b: string; patterns: Pattern[] }) {
    const { t } = useTranslation();
    const colors = useThemeColor();
    const say = useStatText();
    if (!patterns.length) return null;
    const sides = [{ key: "a", name: a, opacity: 1 }, { key: "b", name: b, opacity: 0.4 }] as const;
    return (
        <View style={{ marginTop: 12, gap: 12 }}>
            <Text style={[type.strong, { color: colors.text }]}>{title}</Text>
            <View style={styles.legend}>
                {sides.map((side) => (
                    <View key={side.key} style={styles.legendItem}>
                        <View style={[styles.dot, { backgroundColor: colors.shape, opacity: side.opacity }]} />
                        <Text style={[type.small, { color: colors.text }]}>{side.name}</Text>
                    </View>
                ))}
            </View>
            {patterns.map((item) => (
                <View key={item.stat} accessible accessibilityLabel={`${t(`app.recovery.stat.${item.stat}`)}: ${a} ${say(item.stat, item.a)}, ${b} ${say(item.stat, item.b)}`} style={styles.pair}>
                    <View style={styles.pairName}>
                        <Ionicons name={MEASURES[item.stat].icon} size={15} color={colors[MEASURES[item.stat].about]} />
                        <Text style={[type.small, { color: colors.secondaryText }]}>{t(`app.recovery.stat.${item.stat}`)}</Text>
                    </View>
                    <View style={{ gap: 3 }}>
                        {sides.map((side) => (
                            <View key={side.key} style={styles.pairLine}>
                                <View style={{ flex: 1 }}><View style={{ width: `${(item[side.key] / Math.max(item.a, item.b)) * 100}%`, height: 14, borderRadius: 4, backgroundColor: colors[MEASURES[item.stat].about], opacity: side.opacity }} /></View>
                                <Text style={[type.small, styles.pairValue, { color: colors.text }]}>{say(item.stat, item[side.key])}</Text>
                            </View>
                        ))}
                    </View>
                </View>
            ))}
        </View>
    );
}

export default function HealthPage() {
    const router = useRouter();
    const { t } = useTranslation();
    const colors = useThemeColor();
    const dateText = useDateText();
    const say = useStatText();
    const [days, setDays] = useState<HealthDay[] | null>(null);
    const [runs, setRuns] = useState<RunEffort[]>([]);
    const [sessions, setSessions] = useState<Session[]>([]);
    /** Titles of what the plan has for today. */
    const [planned, setPlanned] = useState<string[]>([]);
    const [failed, setFailed] = useState(false);
    const [busy, setBusy] = useState(false);
    const [note, setNote] = useState("");
    const [length, setLength] = useState<(typeof PERIODS)[number]>(28);
    const [today, setToday] = useState(false);
    const [stat, setStat] = useState<Stat>("sleep");
    const chart = useRef<View>(null);
    const [deleting, setDeleting] = useState(false);

    const show = useCallback(async () => {
        const [health, efforts, trained] = await Promise.all([loadHealth(), loadRunEfforts(), loadSessions()]);
        setDays(health);
        setRuns(efforts);
        setSessions(trained);
        loadPlan().then((plan) => {
            const date = getLocalYYYYMMDD();
            setPlanned((plan?.sessions ?? []).filter((session) => session.date === date && session.status === "planned" && session.mode !== "rest").map((session) => session.title));
        }).catch((error) => console.error("Error loading the plan:", error)); // the page works without it
        return health;
    }, []);

    const update = useCallback(async (known: HealthDay[]) => {
        setBusy(true);
        setNote("");
        const result = await updateFromGarmin(known);
        try {
            if (result?.status === "updated") await show();
            setNote(!result ? "unavailable" : result.status === "error" ? result.reason : result.status === "disconnected" ? "disconnected" : result.adjustments.length ? "adjusted" : "");
        } catch (error) {
            console.error("Error loading health data:", error);
            setNote("failed");
        }
        setBusy(false);
    }, [show]);

    const load = useCallback(async () => {
        setFailed(false);
        try {
            const health = await show();
            if (await isUpdateDue(health)) await update(health);
        } catch (error) {
            console.error("Error loading health data:", error);
            setFailed(true);
        }
    }, [show, update]);
    useFocusEffect(useCallback(() => { load(); }, [load]));

    const patterns = useMemo(() => {
        const trained = sessionsByDay(sessions);
        return { trained, training: afterTraining(days ?? [], trained), late: afterLateNights(days ?? []) };
    }, [days, sessions]);

    async function remove() {
        try {
            await deleteHealth();
            setDeleting(false);
            setDays([]);
        } catch (error) {
            console.error("Error deleting health data:", error);
            setNote("not_deleted");
        }
    }

    const message = note ? (
        <View style={{ marginTop: 16, gap: 12, alignItems: "flex-start" }}>
            <Text accessibilityRole="alert" style={[type.body, { color: colors.text }]}>{t(["not_deleted", "adjusted", "disconnected"].includes(note) ? `app.recovery.note.${note}` : note === "unavailable" ? "app.garmin.unavailable" : `app.garmin.error.${note}`)}</Text>
            {["disconnected", "renew"].includes(note) ? <Button label={t("app.recovery.connect")} kind="quiet" onPress={() => router.push("/app/garmin" as any)} /> : null}
            {note === "adjusted" ? <Button label={t("app.today.open_plan")} kind="quiet" onPress={() => router.push("/app/program-calendar" as any)} /> : null}
        </View>
    ) : null;

    if (!days) return <Screen title={t("app.recovery.title")}>{failed ? <Notice text={t("app.recovery.error")} action={t("app.plan.retry")} onAction={load} /> : <Loading />}</Screen>;
    if (!days.length) {
        return (
            <Screen title={t("app.recovery.title")}>
                <Text style={[type.body, { color: colors.text, marginTop: 8 }]}>{t("app.recovery.intro")}</Text>
                <Text style={[type.body, { color: colors.secondaryText, marginTop: 12 }]}>{t("app.recovery.privacy")}</Text>
                {message}
                <View style={styles.actions}><Button label={t(busy ? "app.recovery.updating" : "app.recovery.start")} disabled={busy} onPress={() => update(days)} /></View>
            </Screen>
        );
    }

    const date = getLocalYYYYMMDD();
    const recovery = assessRecovery(days);
    const updated = new Date(Math.max(...days.map((day) => Date.parse(day.updated_at))));
    const summaries = STATS.flatMap((item) => { const summary = summarize(days, item, length); return summary ? [{ stat: item, ...summary }] : []; });
    const shown = summaries.some((item) => item.stat === stat) ? stat : summaries[0]?.stat;
    const every = eachDay(days, length);
    const nights = every.flatMap((item) => item.data && item.data.sleep_seconds !== null ? [item.data] : []);
    const clock = (minutes: number | null) => minutes === null ? null : `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
    const active = summarize(days, "active_minutes", 7);
    // Like the total, without today, which isn't over yet.
    const week = eachDay(days, 7).flatMap(({ day, data }) => { const minutes = day === date || !data ? null : statOf(data, "active_minutes"); return minutes ? [{ day, minutes }] : []; });
    const bed = clock(usualClock(nights.map((day) => day.sleep_start))), wake = clock(usualClock(nights.map((day) => day.sleep_end)));
    const mood = recovery?.state === "usual" ? colors.success : colors.text;
    function choose(next: Stat) {
        setStat(next);
        // On the web this is the page element itself, which can bring the chart into view on a phone.
        (chart.current as unknown as HTMLElement | null)?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
    }

    return (
        <Screen title={t("app.recovery.title")} wide action={<Button label={t(busy ? "app.recovery.updating" : "app.recovery.refresh")} kind="quiet" disabled={busy} onPress={() => update(days)} />}>
            <Text accessibilityLiveRegion="polite" style={[type.small, { color: colors.secondaryText }]}>
                {t("app.recovery.updated", { time: dateText(updated, getLocalYYYYMMDD(updated) === date ? "HH:mm" : "d MMM, HH:mm") })}
            </Text>
            {message}

            <Board>
            <Panel>
                <View style={styles.state}>
                    <View style={[styles.mood, { backgroundColor: mood }]}><Ionicons name={recovery ? STATE_ICONS[recovery.state] : "watch"} size={28} color={recovery?.state === "usual" ? colors.onColor : colors.background} /></View>
                    <View style={{ flex: 1 }}>
                        <Text accessibilityRole="header" style={[type.heading, { color: colors.text }]}>{t(recovery ? `app.recovery.state.${recovery.state}` : "app.recovery.none_today")}</Text>
                        <Text style={[type.small, { color: colors.secondaryText }]}>{recovery ? planned.length ? `${planned.join(" + ")}: ${t(`app.recovery.advice.${recovery.state}`)}` : t(`app.recovery.advice_rest.${recovery.state}`) : t("app.recovery.no_today", { date: dateText(days[days.length - 1].day, "d MMMM") })}</Text>
                    </View>
                </View>
                {recovery?.signs.length ? (
                    <View style={styles.signs}>
                        {recovery.signs.map((sign) => <Text key={sign} style={[type.small, styles.sign, { color: colors.text, backgroundColor: colors.secondary }]}>{t(`app.recovery.sign.${sign}`)}</Text>)}
                    </View>
                ) : null}
                {recovery ? <RecoveryGauges days={days} recovery={recovery} /> : null}
                {recovery ? (
                    <View style={styles.gaugeFoot}>
                        <TextLink label={t(today ? "app.recovery.less" : "app.recovery.why_today")} onPress={() => setToday(!today)} />
                        {hasUsual(days, recovery) ? (
                            <View style={styles.legendItem}>
                                <View style={{ width: 3, height: 16, borderRadius: 2, backgroundColor: colors.text }} />
                                <Text style={[type.small, { color: colors.secondaryText }]}>{t("app.recovery.usual_mark")}</Text>
                            </View>
                        ) : null}
                    </View>
                ) : null}
                {recovery && today ? (
                    <View style={{ marginTop: 10 }}>
                        <Text style={[type.small, { color: colors.secondaryText, marginBottom: 14 }]}>{t("app.recovery.numbers_hint")}</Text>
                        {(["sleep", "resting_hr", "battery"] as const).map((kind) => <MeasureToday key={kind} days={days} day={recovery.day} measure={kind} />)}
                        <Text style={[type.small, { color: colors.secondaryText, marginTop: 10 }]}>{t("app.recovery.guide")}</Text>
                    </View>
                ) : null}
            </Panel>

            {shown ? (
                <Section key={shown} title={t(`app.recovery.stat.${shown}`)} hint={t(`app.recovery.hint.${shown}`)}>
                    <View ref={chart} style={{ scrollMarginTop: 90 } as object}>
                        <Choices value={length} onChange={setLength} options={PERIODS.map((value) => ({ value, label: t(`app.recovery.range_${value}`) }))} />
                        <View style={{ height: 14 }} />
                        <StatChart days={days} stat={shown} length={length} kind={LOOKS[shown].kind} trained={patterns.trained} />
                    </View>
                </Section>
            ) : null}

            <Tiles column="right">
                {summaries.map((item) => {
                    const look = LOOKS[item.stat];
                    const values = squeeze(every.map((day) => day.data && statOf(day.data, item.stat)));
                    const color = colors[MEASURES[item.stat].about];
                    const size = item.change === null ? "" : say(item.stat, Math.abs(item.change));
                    return (
                        <Tile
                            key={item.stat}
                            value={say(item.stat, item.average)}
                            label={t(`app.recovery.stat.${item.stat}`)}
                            mark={<MeasureBadge stat={item.stat} />}
                            color={color}
                            selected={item.stat === shown}
                            onPress={() => choose(item.stat)}
                            corner={item.change === null || size === say(item.stat, 0) ? undefined : <Change up={item.change > 0} good={look.better === (item.change > 0 ? "more" : "less")} text={size} />}
                        >
                            {look.kind === "line" ? <Spark values={values} color={color} /> : <MiniBars parts={values.map((value) => [{ value: value ?? 0, color }])} />}
                        </Tile>
                    );
                })}
            </Tiles>

            {nights.some((night) => night.sleep_start) ? (
                <Section title={t("app.recovery.nights")} action={bed && wake ? <Text style={[type.count, { color: colors.text }]}>{bed} – {wake}</Text> : undefined}>
                    <NightBars nights={nights.slice(-14)} label={bed && wake ? `${t("app.recovery.nights")}: ${t("app.recovery.from_to", { low: bed, high: wake })}` : t("app.recovery.nights")} />
                    <View style={[styles.legend, { marginTop: 8 }]}>
                        {[{ name: t("app.recovery.long_night"), full: true }, { name: t("app.recovery.short_night"), full: false }].map((item) => (
                            <View key={item.name} style={styles.legendItem}>
                                <View style={[styles.dot, { borderWidth: 2, borderColor: colors.sleep, backgroundColor: item.full ? colors.sleep : "transparent" }]} />
                                <Text style={[type.small, { color: colors.text }]}>{item.name}</Text>
                            </View>
                        ))}
                    </View>
                </Section>
            ) : null}

            {active ? (
                <Section column="right" title={t("app.recovery.week_active")} hint={t("app.recovery.week_active_hint")} action={active.total >= WEEK_GOAL ? <Ionicons name="checkmark-circle" size={24} color={colors.success} style={{ marginLeft: "auto" }} /> : undefined}>
                    <Text style={[type.figure, { color: colors.text }]}>{Math.round(active.total)}<Text style={[type.body, { color: colors.secondaryText, letterSpacing: 0 }]}> / {WEEK_GOAL} min</Text></Text>
                    <View style={[styles.goal, { backgroundColor: colors.secondary }]}>
                        {/* One part for each day. */}
                        {week.map((item) => <View key={item.day} style={{ width: `${(item.minutes / Math.max(active.total, WEEK_GOAL)) * 100}%`, height: "100%", borderRightWidth: 2, borderRightColor: colors.background, backgroundColor: colors.energy }} />)}
                    </View>
                </Section>
            ) : null}

            {runs.length ? (
                <Section title={t("app.recovery.runs")} hint={t("app.recovery.runs_hint")}>
                    <View style={[styles.legend, { marginBottom: 8 }]}>
                        {([["easy", 0.3], ["steady", 0.6], ["hard", 1]] as const).map(([key, opacity]) => (
                            <View key={key} style={styles.legendItem}>
                                <View style={[styles.dot, { backgroundColor: colors.run, opacity }]} />
                                <Text style={[type.small, { color: colors.text }]}>{t(`app.recovery.effort.${key}`)}</Text>
                            </View>
                        ))}
                    </View>
                    {runs.map((run) => <EffortBar key={run.id} run={run} />)}
                </Section>
            ) : null}

            {patterns.training.length || patterns.late.length ? (
                <Section column="right" title={t("app.recovery.patterns")} hint={t("app.recovery.patterns_hint", { count: days.length })}>
                    <PatternBars title={t("app.recovery.after_training")} a={t("app.recovery.trained")} b={t("app.recovery.rested")} patterns={patterns.training} />
                    <PatternBars title={t("app.recovery.after_late")} a={t("app.recovery.late")} b={t("app.recovery.not_late")} patterns={patterns.late} />
                </Section>
            ) : null}
            </Board>

            <View style={{ marginTop: 28 }}>
                <Text style={[type.small, { color: colors.secondaryText }]}>{t(deleting ? "app.recovery.delete_hint" : "app.recovery.privacy")}</Text>
                <View style={styles.actions}>
                    <Button label={t(deleting ? "app.recovery.delete_confirm" : "app.recovery.delete")} kind="danger" onPress={() => deleting ? remove() : setDeleting(true)} />
                    {deleting ? <Button label={t("app.recovery.keep")} kind="quiet" onPress={() => setDeleting(false)} /> : null}
                </View>
            </View>
        </Screen>
    );
}

const styles = StyleSheet.create({
    actions: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 18 },
    state: { flexDirection: "row", alignItems: "center", gap: 12 },
    mood: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center" },
    reading: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 6 },
    signs: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 14 },
    sign: { paddingHorizontal: 12, paddingVertical: 5, borderRadius: 15, overflow: "hidden" },
    gaugeFoot: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    run: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 36 },
    runDay: { width: 56 },
    effort: { flex: 1, flexDirection: "row", gap: 2, height: 20 },
    legend: { flexDirection: "row", flexWrap: "wrap", columnGap: 18, rowGap: 4 },
    legendItem: { flexDirection: "row", alignItems: "center", gap: 7 },
    dot: { width: 12, height: 12, borderRadius: 6 },
    pair: { gap: 4 },
    pairName: { flexDirection: "row", alignItems: "center", gap: 6 },
    pairLine: { flexDirection: "row", alignItems: "center", gap: 10 },
    pairValue: { width: 66, textAlign: "right", fontVariant: ["tabular-nums"] },
    goal: { flexDirection: "row", height: 24, borderRadius: 8, marginTop: 12, overflow: "hidden" },
});
