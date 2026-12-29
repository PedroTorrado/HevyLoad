import { Ionicons } from "@expo/vector-icons";
import { addDays, format, parseISO } from "date-fns";
import * as Clipboard from "expo-clipboard";
import { useRouter } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../../components/text";
import { isDone, SessionMark, WeekPlan } from "../../components/glance";
import { LongText, MadeChange, PlanBars, useSessionSummary, type PlanWeekBar } from "../../components/plan-parts";
import { Suggestion } from "../../components/suggestion";
import { Board, Button, Figures, IconButton, Loading, Screen, Section, TextLink, type, useDateText } from "../../components/ui";
import { getLocalYYYYMMDD } from "../../lib/date-utils";
import { upcomingEvents } from "../../lib/plan-events";
import { openSuggestions, planWeek, type PlanChange, type PlanSession } from "../../lib/plan";
import { kindOf, KINDS, useKindColor, useThemeColor } from "../../lib/theme";
import { usePlan } from "../../lib/use-plan";
import { hoursText } from "../../lib/year-stats";

const TEST_TITLE = /\b(benchmark|test|race|1rm|2rm|3rm)\b(?![- ](pace|order|week))/i;

export default function PlanPage() {
    const router = useRouter();
    const { t, i18n } = useTranslation();
    const colors = useThemeColor();
    const dateText = useDateText();
    const summarize = useSessionSummary();
    const kindColor = useKindColor();

    const { plan, failed, message, busy, load, decide } = usePlan();
    const [copied, setCopied] = useState(false);
    const [chosenWeek, setChosenWeek] = useState<number | null>(null);
    const [allChanges, setAllChanges] = useState(false);

    const openWorkout = (id: string) => router.push(`/app/session/${id}` as any);

    async function copyRequest() {
        await Clipboard.setStringAsync(t("app.plan.request"));
        setCopied(true);
    }

    if (plan === undefined && !failed) return <Screen title={t("app.plan.title")}><Loading /></Screen>;
    if (failed && !plan) {
        return (
            <Screen title={t("app.plan.title")}>
                <Text style={[type.body, styles.lead, { color: colors.text }]}>{t("app.plan.error")}</Text>
                <View style={styles.actions}><Button label={t("app.plan.retry")} onPress={load} /></View>
            </Screen>
        );
    }
    if (!plan) {
        return (
            <Screen title={t("app.plan.no_plan")}>
                <Text style={[type.body, styles.lead, { color: colors.text }]}>{t("app.plan.no_plan_hint")}</Text>
                <View style={styles.actions}><Button label={t("app.today.import_plan")} onPress={() => router.push("/app/plan-file" as any)} /></View>
            </Screen>
        );
    }

    const { program, sessions, changes } = plan;
    const today = getLocalYYYYMMDD();
    const currentWeek = planWeek(program, today);
    const week = chosenWeek ?? currentWeek;
    const weekStart = addDays(parseISO(program.start_date), (week - 1) * 7);
    const days = Array.from({ length: 7 }, (_, index) => format(addDays(weekStart, index), "yyyy-MM-dd"));
    const testWeeks = new Set(sessions.filter((session) => TEST_TITLE.test(session.title)).map((session) => planWeek(program, session.date)));
    const events = upcomingEvents(plan.events, today);
    const suggestions = openSuggestions(plan);
    const wholePlan = suggestions.filter((change) => !change.session_id);
    const waitingIds = new Set(suggestions.map((change) => change.session_id));
    const waitingWeeks = new Set(sessions.filter((session) => waitingIds.has(session.id)).map((session) => planWeek(program, session.date)));
    const openIds = new Set(suggestions.map((change) => change.id));
    const training = sessions.filter((session) => session.mode !== "rest");
    const weekSessions = training.filter((session) => days.includes(session.date));
    // Without any planned times, a bar counts sessions instead.
    const timed = training.some((session) => session.details?.duration_minutes);
    const bars: PlanWeekBar[] = Array.from({ length: program.duration_weeks }, (_, index) => ({ week: index + 1, parts: { other: 0, run: 0, mixed: 0 }, test: testWeeks.has(index + 1), waiting: waitingWeeks.has(index + 1) }));
    for (const session of training) bars[planWeek(program, session.date) - 1].parts[kindOf(session.mode)] += timed ? session.details?.duration_minutes ?? 0 : 1;
    const sizeOf = (bar: PlanWeekBar) => KINDS.reduce((sum, kind) => sum + bar.parts[kind], 0);
    const showSize = (bar: PlanWeekBar) => timed ? hoursText(sizeOf(bar)) : t("app.plan.count", { count: sizeOf(bar) });
    const kinds = KINDS.filter((kind) => bars.some((bar) => bar.parts[kind] > 0));
    const km = weekSessions.reduce((sum, session) => sum + (session.details?.distance_km ?? 0), 0);
    const span = `${dateText(days[0], "d MMM")} – ${dateText(days[6], "d MMM")}`;
    const settled = changes.filter((change) => !openIds.has(change.id)).slice(0, 10);
    const shownChanges = allChanges ? settled : settled.slice(0, 3);
    const sessionOf = (change: PlanChange) => sessions.find((session) => session.id === change.session_id);
    const canUndo = (change: PlanChange) => change.status === "applied" && sessionOf(change)?.status === "planned";
    const sourceName = (change: PlanChange) => t(`app.plan.from_${change.source === "review" ? "claude" : change.source}`);

    function changeHeading(change: PlanChange) {
        const session = sessionOf(change);
        return session ? `${dateText(session.date, "EEE d MMM")}, ${session.title}` : t("app.plan.whole_plan");
    }

    function renderSession(session: PlanSession) {
        const settledDay = session.status !== "planned" || session.date < today;
        return (
            <Pressable
                key={session.id}
                accessibilityRole="button"
                onPress={() => openWorkout(session.id)}
                style={({ pressed }) => [styles.session, { borderTopColor: colors.border, opacity: pressed ? 0.6 : 1 }]}
            >
                <SessionMark mode={session.mode} done={isDone(session.status)} />
                <View style={{ flex: 1 }}>
                    <Text style={[type.strong, { color: settledDay ? colors.secondaryText : colors.text }]}>{session.title}</Text>
                    <Text style={[type.small, { color: colors.secondaryText }]}><Text style={{ color: colors.text, fontWeight: "600" }}>{session.date === today ? t("app.plan.today") : dateText(session.date, "EEE d")}</Text>  {session.status === "planned" ? summarize(session) : t(`app.plan.status.${session.status}`)}</Text>
                    {waitingIds.has(session.id) ? <Text style={[type.small, styles.waiting, { color: colors.text, backgroundColor: colors.suggestion }]}>{t("app.plan.waiting")}</Text> : null}
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.secondaryText} />
            </Pressable>
        );
    }

    return (
        <Screen wide title={t("app.plan.title")}>
            {message ? <Text accessibilityRole="alert" style={[type.strong, { color: colors.error, marginTop: 16 }]}>{message}</Text> : null}

            {wholePlan.map((change) => <Suggestion key={change.id} change={change} title={`${t("app.plan.suggestions")}: ${t("app.plan.whole_plan").toLowerCase()}`} busy={busy} onDecide={(action) => decide(change.id, action)} />)}

            <Board>
            {events.length ? (
                <Section title={t("app.plan.events")}>
                    {events.map((event) => {
                        const about = [dateText(event.date, "EEE d MMM yyyy"), event.location, event.category].filter(Boolean).join(", ");
                        return (
                            <View key={event.id} accessible accessibilityLabel={[t("app.goals.countdown", { count: event.days, event: event.name }), about, event.target].filter(Boolean).join(", ")} style={[styles.event, { borderTopColor: colors.border }]}>
                                <View style={styles.countdown}>
                                    <Text style={[type.figure, { color: colors.text }]}>{event.days}</Text>
                                    <Text style={[type.small, { color: colors.secondaryText }]}>{t("app.goals.days", { count: event.days })}</Text>
                                </View>
                                <View style={{ flex: 1 }}>
                                    <Text style={[type.strong, { color: colors.text }]}>{event.name}</Text>
                                    <Text style={[type.small, { color: colors.secondaryText }]}>{about}</Text>
                                </View>
                                {event.target ? <Text style={[/\d:\d/.test(event.target) ? type.count : type.small, styles.eventTarget, { color: colors.text }]}>{event.target}</Text> : null}
                            </View>
                        );
                    })}
                </Section>
            ) : null}

            <Section title={program.name} hint={t(timed ? "app.plan.bars_hint" : "app.plan.bars_hint_count")}>
                <Text style={[type.figure, { color: colors.text }]}>{showSize(bars[week - 1])}</Text>
                <Text style={[type.small, { color: colors.secondaryText }]}>{t("app.goals.week_of", { week, weeks: program.duration_weeks })}, {span}</Text>
                <PlanBars weeks={bars} current={currentWeek} selected={week} onSelect={setChosenWeek} describe={(bar) => `${t("app.goals.week_of", { week: bar.week, weeks: program.duration_weeks })}: ${showSize(bar)}${bar.test ? `, ${t("app.plan.test")}` : ""}${bar.waiting ? `, ${t("app.plan.waiting")}` : ""}`} />
                <View style={styles.legend}>
                    {kinds.map((kind) => (
                        <View key={kind} style={styles.legendItem}>
                            <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: kindColor(kind) }} />
                            <Text style={[type.small, { color: colors.text }]}>{kind === "mixed" ? t("app.plan.mixed") : t(`app.year.${kind}`)}</Text>
                        </View>
                    ))}
                    {testWeeks.size ? (
                        <View style={styles.legendItem}>
                            <Ionicons name="flag" size={12} color={colors.secondaryText} />
                            <Text style={[type.small, { color: colors.text }]}>{t("app.plan.test")}</Text>
                        </View>
                    ) : null}
                    {waitingWeeks.size ? (
                        <View style={styles.legendItem}>
                            <View style={{ width: 12, height: 12, borderRadius: 3, backgroundColor: colors.suggestion, borderWidth: 1, borderColor: colors.control }} />
                            <Text style={[type.small, { color: colors.text }]}>{t("app.plan.waiting")}</Text>
                        </View>
                    ) : null}
                </View>
            </Section>

            <Section
                title={week === currentWeek ? t("app.plan.this_week") : t("app.plan.week", { week })}
                action={(
                    <View style={styles.weekNav}>
                        <IconButton icon="chevron-back" label={t("app.plan.prev")} disabled={week <= 1} onPress={() => setChosenWeek(week - 1)} />
                        <IconButton icon="chevron-forward" label={t("app.plan.next")} disabled={week >= program.duration_weeks} onPress={() => setChosenWeek(week + 1)} />
                    </View>
                )}
            >
                <WeekPlan
                    days={days.map((day) => ({ day, items: weekSessions.filter((session) => session.date === day) }))}
                    today={today}
                    onPick={openWorkout}
                    describe={(day, items) => `${dateText(day, "EEEE d MMMM")}: ${items.length ? items.map((item) => `${weekSessions.find((session) => session.id === item.id)?.title}, ${t(`app.plan.status.${item.status}`)}`).join("; ") : t("app.plan.rest")}`}
                />
                <View style={{ marginTop: 18, marginBottom: 14 }}>
                    <Figures small items={[
                        { label: t("app.plan.done"), value: `${weekSessions.filter((session) => isDone(session.status)).length} / ${weekSessions.length}` },
                        ...(timed ? [{ label: t("app.plan.planned_time"), value: showSize(bars[week - 1]) }] : []),
                        ...(km > 0 ? [{ label: t("app.plan.planned_run"), value: `${km.toLocaleString(i18n.language, { maximumFractionDigits: 1 })} km` }] : []),
                    ]} />
                </View>
                {weekSessions.map(renderSession)}
            </Section>

            {settled.length ? (
                <Section column="right" title={t("app.plan.changes")}>
                    {shownChanges.map((change) => (
                        <MadeChange key={change.id} ruled busy={busy} onUndo={canUndo(change) ? () => decide(change.id, "undo") : undefined}>
                            <Ionicons name={change.status === "applied" ? "checkmark-circle" : change.status === "reverted" ? "arrow-undo-circle" : change.status === "rejected" ? "close-circle" : "time"} size={26} color={change.status === "applied" ? colors.success : colors.control} />
                            <View style={{ flex: 1 }}>
                                <LongText strong full={allChanges} text={change.reason} />
                                <Text style={[type.small, { color: colors.secondaryText }]}>{sourceName(change)}, {t(`app.plan.state.${change.status}`).toLowerCase()} {dateText(change.created_at, "d MMM")}</Text>
                                {allChanges ? <Text style={[type.small, { color: colors.secondaryText }]}>{changeHeading(change)}</Text> : null}
                            </View>
                        </MadeChange>
                    ))}
                    <TextLink label={t(allChanges ? "app.plan.less" : "app.plan.more")} onPress={() => setAllChanges(!allChanges)} />
                </Section>
            ) : null}

            </Board>
            <View style={{ marginTop: 24, gap: 12 }}>
                <TextLink label={t(copied ? "app.plan.copied" : "app.plan.copy")} onPress={copyRequest} />
                <TextLink label={t("app.plan.file")} onPress={() => router.push("/app/plan-file" as any)} />
            </View>
        </Screen>
    );
}

const styles = StyleSheet.create({
    lead: { marginTop: 16 },
    actions: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 18 },
    legend: { flexDirection: "row", flexWrap: "wrap", columnGap: 18, rowGap: 4, marginTop: 10 },
    legendItem: { flexDirection: "row", alignItems: "center", gap: 7 },
    weekNav: { flexDirection: "row", marginRight: -10 },
    event: { flexDirection: "row", alignItems: "center", gap: 16, borderTopWidth: 1, paddingVertical: 10 },
    eventTarget: { maxWidth: "35%", textAlign: "right" },
    countdown: { minWidth: 72, alignItems: "flex-start" },
    session: { flexDirection: "row", alignItems: "center", gap: 12, borderTopWidth: 1, paddingVertical: 12, minHeight: 52 },
    waiting: { alignSelf: "flex-start", marginTop: 4, paddingHorizontal: 8, borderRadius: 4, overflow: "hidden" },
});
