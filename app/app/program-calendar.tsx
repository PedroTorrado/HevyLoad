import { Ionicons } from "@expo/vector-icons";
import { addDays, format, parseISO } from "date-fns";
import * as Clipboard from "expo-clipboard";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { ChangeLines, SessionPrescription, useSessionSummary } from "../../components/plan-parts";
import { Button, Screen, Section, SessionGlyph, TextLink, type, useDateText, WeekStrip } from "../../components/ui";
import { getLocalYYYYMMDD } from "../../lib/date-utils";
import { decideChange, loadPlan, openSuggestions, planWeek, setSessionStatus, type Plan, type PlanChange, type PlanSession } from "../../lib/plan";
import type { CalendarSessionStatus } from "../../lib/program-calendar";
import { useThemeColor } from "../../lib/theme";

const TEST_TITLE = /\b(benchmark|test|race|1rm|2rm|3rm)\b(?![- ](pace|order|week))/i;

export default function PlanPage() {
    const router = useRouter();
    const { t } = useTranslation();
    const colors = useThemeColor();
    const dateText = useDateText();
    const summarize = useSessionSummary();

    const [plan, setPlan] = useState<Plan | null>(null);
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);
    const [message, setMessage] = useState("");
    const [busy, setBusy] = useState(false);
    const [copied, setCopied] = useState(false);
    const [chosenWeek, setChosenWeek] = useState<number | null>(null);
    const [openSession, setOpenSession] = useState<string | null>(null);

    const load = useCallback(async () => {
        setFailed(false);
        try {
            setPlan(await loadPlan());
        } catch (error) {
            console.error("Error loading plan:", error);
            setFailed(true);
        } finally {
            setLoading(false);
        }
    }, []);
    useFocusEffect(useCallback(() => { load(); }, [load]));

    async function save(action: () => Promise<void>) {
        setBusy(true);
        setMessage("");
        try {
            await action();
            await load();
        } catch (error) {
            console.error("Error saving plan change:", error);
            setMessage(t("app.plan.failed"));
        } finally {
            setBusy(false);
        }
    }
    const decide = (id: string, action: "accept" | "reject" | "undo") => save(() => decideChange(id, action));

    async function copyRequest() {
        await Clipboard.setStringAsync(t("app.plan.request"));
        setCopied(true);
    }

    if (loading && !plan) return <Screen title={t("app.plan.title")}><ActivityIndicator size="large" color={colors.tint} style={{ marginTop: 80 }} /></Screen>;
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
    const suggestions = openSuggestions(plan);
    const openIds = new Set(suggestions.map((change) => change.id));
    const settled = changes.filter((change) => !openIds.has(change.id)).slice(0, 10);
    const sessionOf = (change: PlanChange) => sessions.find((session) => session.id === change.session_id);
    const canUndo = (change: PlanChange) => change.status === "applied" && sessionOf(change)?.status === "planned";
    const sourceName = (change: PlanChange) => t(`app.plan.from_${change.source === "review" ? "claude" : change.source}`);

    function evidenceText(change: PlanChange): string {
        const { summary, workout, workout_date: date } = change.evidence ?? {};
        if (typeof summary === "string") return summary;
        return [workout, typeof date === "string" ? dateText(date, "d MMMM") : null].filter((part) => typeof part === "string").join(", ");
    }

    function changeHeading(change: PlanChange) {
        const session = sessionOf(change);
        return session ? `${dateText(session.date, "EEEE d MMMM")}, ${session.title}` : t("app.plan.whole_plan");
    }

    function renderSuggestion(change: PlanChange) {
        const evidence = evidenceText(change);
        return (
            <View key={change.id} style={[styles.suggestion, { backgroundColor: colors.suggestion }]}>
                <Text style={[type.small, { color: colors.text }]}>{changeHeading(change)}</Text>
                <Text style={[type.heading, { color: colors.text, marginTop: 4 }]}>{change.reason}</Text>
                <ChangeLines change={change} />
                {evidence ? <Text style={[type.small, { color: colors.text, marginTop: 12 }]}>{t("app.plan.evidence", { text: evidence })}</Text> : null}
                <View style={styles.actions}>
                    <Button label={t("app.plan.accept")} disabled={busy} onPress={() => decide(change.id, "accept")} />
                    <Button label={t("app.plan.decline")} kind="quiet" disabled={busy} onPress={() => decide(change.id, "reject")} />
                </View>
            </View>
        );
    }

    function renderSession(session: PlanSession) {
        const open = openSession === session.id;
        const done = session.status !== "planned";
        const waiting = suggestions.some((change) => change.session_id === session.id);
        const applied = changes.filter((change) => change.session_id === session.id && change.status === "applied");
        const mark = (status: CalendarSessionStatus) => save(() => setSessionStatus(session.id, status));
        return (
            <View key={session.id}>
                <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded: open }}
                    accessibilityHint={t(open ? "app.plan.hide" : "app.plan.show")}
                    onPress={() => setOpenSession(open ? null : session.id)}
                    style={({ pressed }) => [styles.sessionHead, { opacity: pressed ? 0.6 : 1 }]}
                >
                    <SessionGlyph mode={session.mode} color={done ? colors.secondaryText : colors.text} />
                    <View style={{ flex: 1 }}>
                        <Text style={[type.strong, { color: done ? colors.secondaryText : colors.text }]}>{session.title}</Text>
                        <Text style={[type.small, { color: colors.secondaryText }]}>{done ? t(`app.plan.status.${session.status}`) : summarize(session)}</Text>
                        {waiting ? <Text style={[type.small, styles.waiting, { color: colors.text, backgroundColor: colors.suggestion }]}>{t("app.plan.waiting")}</Text> : null}
                    </View>
                    <Ionicons name={open ? "chevron-up" : "chevron-down"} size={18} color={colors.secondaryText} />
                </Pressable>
                {open ? (
                    <View style={styles.sessionBody}>
                        {applied.map((change) => (
                            <View key={change.id} style={styles.applied}>
                                <Text style={[type.small, { flex: 1, color: colors.text }]}><Text style={{ fontWeight: "700" }}>{sourceName(change)}: </Text>{change.reason}</Text>
                                {canUndo(change) ? <TextLink label={t("app.plan.undo")} onPress={() => decide(change.id, "undo")} /> : null}
                            </View>
                        ))}
                        <SessionPrescription session={session} />
                        <View style={styles.actions}>
                            {session.workout_id ? <Button label={t("app.plan.see_workout")} kind="quiet" onPress={() => router.push(`/app/workout/${session.workout_id}` as any)} /> : null}
                            {session.status === "planned" ? (
                                <>
                                    {session.date <= today ? <Button label={t("app.plan.mark_done")} disabled={busy} onPress={() => mark("completed")} /> : null}
                                    <Button label={t("app.plan.skip")} kind="quiet" disabled={busy} onPress={() => mark("skipped")} />
                                </>
                            ) : !session.workout_id ? <Button label={t("app.plan.reset")} kind="quiet" disabled={busy} onPress={() => mark("planned")} /> : null}
                        </View>
                    </View>
                ) : null}
            </View>
        );
    }

    return (
        <Screen title={t("app.plan.title")}>
            <Text style={[type.body, { color: colors.secondaryText }]}>{program.name}</Text>
            {message ? <Text accessibilityRole="alert" style={[type.strong, { color: colors.error, marginTop: 16 }]}>{message}</Text> : null}

            <Section title={t("app.plan.suggestions")}>
                {suggestions.length ? suggestions.map(renderSuggestion) : (
                    <Text style={[type.body, { color: colors.text }]}>{t("app.plan.none")} <Text style={{ color: colors.secondaryText }}>{t("app.plan.none_hint")}</Text></Text>
                )}
                <View style={{ marginTop: 10 }}><TextLink label={t(copied ? "app.plan.copied" : "app.plan.copy")} onPress={copyRequest} /></View>
            </Section>

            <Section
                title={week === currentWeek ? t("app.plan.this_week") : t("app.plan.week", { week })}
                action={(
                    <View style={styles.weekNav}>
                        <Pressable accessibilityRole="button" accessibilityLabel={t("app.plan.prev")} disabled={week <= 1} onPress={() => setChosenWeek(week - 1)} style={styles.arrow}>
                            <Ionicons name="chevron-back" size={22} color={week <= 1 ? colors.border : colors.text} />
                        </Pressable>
                        <Pressable accessibilityRole="button" accessibilityLabel={t("app.plan.next")} disabled={week >= program.duration_weeks} onPress={() => setChosenWeek(week + 1)} style={styles.arrow}>
                            <Ionicons name="chevron-forward" size={22} color={week >= program.duration_weeks ? colors.border : colors.text} />
                        </Pressable>
                    </View>
                )}
            >
                <Text style={[type.small, { color: colors.secondaryText }]}>{dateText(days[0], "d MMMM")} – {dateText(days[6], "d MMMM")}</Text>
                <WeekStrip weeks={program.duration_weeks} current={currentWeek} tall={testWeeks} selected={week} onSelect={setChosenWeek} />
                <View style={{ marginTop: 16 }}>
                    {days.map((day) => {
                        const daySessions = sessions.filter((session) => session.date === day);
                        const isToday = day === today;
                        return (
                            <View key={day} style={[styles.day, { borderTopColor: colors.border }]}>
                                <View style={styles.dayDate}>
                                    <Text numberOfLines={1} style={[type.strong, { color: isToday ? colors.tint : colors.text }]}>{dateText(day, "EEE d")}</Text>
                                    {isToday ? <Text style={[type.small, { color: colors.tint }]}>{t("app.plan.today")}</Text> : null}
                                </View>
                                <View style={{ flex: 1 }}>
                                    {daySessions.length ? daySessions.map(renderSession) : <Text style={[type.body, styles.rest, { color: colors.secondaryText }]}>{t("app.plan.rest")}</Text>}
                                </View>
                            </View>
                        );
                    })}
                </View>
            </Section>

            {settled.length ? (
                <Section title={t("app.plan.changes")}>
                    {settled.map((change) => (
                        <View key={change.id} style={[styles.settled, { borderTopColor: colors.border }]}>
                            <View style={{ flex: 1 }}>
                                <Text style={[type.small, { color: colors.secondaryText }]}>{changeHeading(change)}</Text>
                                <Text style={[type.body, { color: colors.text }]}>{change.reason}</Text>
                                <Text style={[type.small, { color: colors.secondaryText }]}>{sourceName(change)}, {t(`app.plan.state.${change.status}`).toLowerCase()} {dateText(change.created_at, "d MMM")}</Text>
                            </View>
                            {canUndo(change) ? <TextLink label={t("app.plan.undo")} onPress={() => decide(change.id, "undo")} /> : null}
                        </View>
                    ))}
                </Section>
            ) : null}

            <View style={{ marginTop: 44 }}><TextLink label={t("app.plan.file")} onPress={() => router.push("/app/plan-file" as any)} /></View>
        </Screen>
    );
}

const styles = StyleSheet.create({
    lead: { marginTop: 16 },
    suggestion: { borderRadius: 10, padding: 20, marginTop: 10 },
    actions: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 18 },
    weekNav: { flexDirection: "row" },
    arrow: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
    day: { flexDirection: "row", borderTopWidth: 1, gap: 12 },
    dayDate: { width: 68, paddingTop: 14 },
    rest: { paddingVertical: 14 },
    sessionHead: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 14, minHeight: 52 },
    waiting: { alignSelf: "flex-start", marginTop: 4, paddingHorizontal: 8, borderRadius: 4, overflow: "hidden" },
    sessionBody: { paddingBottom: 24 },
    applied: { flexDirection: "row", alignItems: "center", gap: 12 },
    settled: { flexDirection: "row", alignItems: "center", gap: 16, borderTopWidth: 1, paddingVertical: 12 },
});
