import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../../../components/text";
import { isDone, SessionMark } from "../../../components/glance";
import { MadeChange, SessionPrescription, useSessionSummary } from "../../../components/plan-parts";
import { RunAbout } from "../../../components/run-about";
import { Suggestion } from "../../../components/suggestion";
import { Button, Loading, Notice, Screen, Section, type, useDateText } from "../../../components/ui";
import { getLocalYYYYMMDD } from "../../../lib/date-utils";
import { openSuggestions, setSessionStatus } from "../../../lib/plan";
import { loadPlanProgress, type PlanGoal } from "../../../lib/plan-goals";
import type { CalendarSessionStatus } from "../../../lib/program-calendar";
import { useThemeColor } from "../../../lib/theme";
import { usePlan } from "../../../lib/use-plan";

/** One planned workout: any suggestion for it first, then all of what to do. */
export default function SessionPage() {
    const { id } = useLocalSearchParams<{ id: string }>();
    const router = useRouter();
    const { t } = useTranslation();
    const colors = useThemeColor();
    const dateText = useDateText();
    const summarize = useSessionSummary();
    const { plan, failed, message, busy, load, save, decide } = usePlan();

    const [goals, setGoals] = useState<PlanGoal[]>([]);
    const session = plan?.sessions.find((item) => item.id === id);
    const lifting = session?.mode === "weight_training";

    // The goals are extra: without them the workout still shows.
    useEffect(() => {
        let current = true;
        if (lifting) loadPlanProgress().then((value) => { if (current) setGoals(value?.targets ?? []); }, (error) => console.error("Error loading goals:", error));
        return () => { current = false; };
    }, [lifting]);

    if (!plan || !session) {
        return (
            <Screen title={t("app.plan.field.title")} back>
                {failed ? <Notice text={t("app.plan.error")} action={t("app.plan.retry")} onAction={load} />
                    : plan === undefined ? <Loading />
                        : <Notice text={t("app.plan.session_missing")} action={t("app.today.open_plan")} onAction={() => router.replace("/app/program-calendar" as any)} />}
            </Screen>
        );
    }

    const today = getLocalYYYYMMDD();
    const suggestions = openSuggestions(plan);
    const here = suggestions.filter((change) => change.session_id === id);
    const waiting = plan.sessions.filter((item) => item.id !== id && suggestions.some((change) => change.session_id === item.id));
    const next = waiting.find((item) => item.date >= session.date) ?? waiting[0];
    const applied = plan.changes.filter((change) => change.session_id === id && change.status === "applied");
    const mark = (status: CalendarSessionStatus) => save(() => setSessionStatus(id, status));
    const date = dateText(session.date, "EEEE d MMMM");
    const summary = summarize(session, false);

    // Once the day is here, saying how it went is what the page is opened for.
    const settle = session.date <= today || session.status !== "planned";
    const actions = (
        <View style={[styles.actions, { marginTop: settle ? 18 : 28 }]}>
            {session.workout_id ? <Button label={t("app.plan.see_workout")} onPress={() => router.push(`/app/workout/${session.workout_id}` as any)} /> : null}
            {session.status === "planned" ? (
                <>
                    {session.date <= today ? <Button label={t("app.plan.mark_done")} disabled={busy} onPress={() => mark("completed")} /> : null}
                    <Button label={t("app.plan.skip")} kind="quiet" disabled={busy} onPress={() => mark("skipped")} />
                </>
            ) : !session.workout_id ? <Button label={t("app.plan.reset")} kind="quiet" disabled={busy} onPress={() => mark("planned")} /> : null}
        </View>
    );

    return (
        <Screen title={session.title} back>
            <View style={styles.when}>
                <SessionMark mode={session.mode} done={isDone(session.status)} />
                <View style={{ flex: 1 }}>
                    <Text style={[type.strong, { color: colors.text }]}>{session.date === today ? t("app.plan.today") : date.charAt(0).toUpperCase() + date.slice(1)}</Text>
                    {summary ? <Text style={[type.small, { color: colors.secondaryText }]}>{summary}</Text> : null}
                    {session.status === "planned" ? null : <Text style={[type.small, { color: colors.text, fontWeight: "600" }]}>{t(`app.plan.status.${session.status}`)}</Text>}
                </View>
            </View>
            {message ? <Text accessibilityRole="alert" style={[type.strong, { color: colors.error, marginTop: 16 }]}>{message}</Text> : null}

            {here.map((change) => <Suggestion key={change.id} change={change} title={t("app.plan.suggestions")} busy={busy} onDecide={(action) => decide(change.id, action)} />)}
            {settle ? actions : null}
            {next ? (
                <Pressable accessibilityRole="button" onPress={() => router.replace(`/app/session/${next.id}` as any)} style={({ pressed }) => [styles.next, { opacity: pressed ? 0.6 : 1 }]}>
                    <Text style={[type.small, { flex: 1, color: colors.text }]}><Text style={{ fontWeight: "700" }}>{t("app.plan.next_suggestion", { count: waiting.length })}: </Text>{dateText(next.date, "EEE d MMM")}, {next.title}</Text>
                    <Ionicons name="chevron-forward" size={18} color={colors.secondaryText} />
                </Pressable>
            ) : null}

            <Section title={t("app.plan.what")}>
                <SessionPrescription session={session} full goals={goals} />
            </Section>
            <RunAbout session={session} plan={plan} />

            {applied.length ? (
                <Section title={t("app.plan.changes")}>
                    {applied.map((change) => (
                        <MadeChange key={change.id} busy={busy} onUndo={session.status === "planned" ? () => decide(change.id, "undo") : undefined}>
                            <Text style={[type.body, { flex: 1, color: colors.text }]}><Text style={{ fontWeight: "700" }}>{t(`app.plan.from_${change.source === "review" ? "claude" : change.source}`)}: </Text>{change.reason}</Text>
                        </MadeChange>
                    ))}
                </Section>
            ) : null}

            {settle ? null : actions}
        </Screen>
    );
}

const styles = StyleSheet.create({
    when: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 6 },
    next: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48, marginTop: 8 },
    actions: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
});
