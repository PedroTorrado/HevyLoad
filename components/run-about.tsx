import { addDays, format, parseISO } from "date-fns";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Text } from "./text";
import type { Plan, PlanSession } from "../lib/plan";
import { upcomingEvents } from "../lib/plan-events";
import { loadPlanProgress, type PlanProgress } from "../lib/plan-goals";
import { runKind } from "../lib/run-types";
import { useKindColor, useThemeColor } from "../lib/theme";
import { goalName, GoalTrack } from "./goal";
import { Row, Section, type, useDateText } from "./ui";

/** What type of run this is and why it is worth doing, then where it sits in the plan. Nothing when the type isn't known. */
export function RunAbout({ session, plan }: { session: PlanSession; plan: Plan }) {
    const { t } = useTranslation();
    const router = useRouter();
    const colors = useThemeColor();
    const kindColor = useKindColor();
    const dateText = useDateText();
    const [progress, setProgress] = useState<PlanProgress | null>(null);
    const kind = runKind(session), known = Boolean(kind);

    // The goal is extra: without it the rest still shows.
    useEffect(() => {
        let current = true;
        if (known) loadPlanProgress().then((value) => { if (current) setProgress(value); }, (error) => console.error("Error loading goals:", error));
        return () => { current = false; };
    }, [known]);

    if (!kind) return null;
    const goal = progress?.targets.filter((item) => item.kind === "run_time" && item.status !== "achieved" && item.target_date >= session.date)
        .sort((a, b) => a.target_date.localeCompare(b.target_date))[0];
    // The first event after this run, or the end of a plan without events.
    const event = progress?.events.length ? upcomingEvents(progress.events, session.date)[0] : progress && { name: progress.event_name, date: progress.event_date };
    const later = plan.sessions.filter((item) => item.date > session.date && item.status === "planned");
    const test = later.find((item) => ["test", "race"].includes(runKind(item)?.type ?? ""));
    const again = later.find((item) => runKind(item)?.type === kind.type && item.id !== test?.id);
    const tomorrow = format(addDays(parseISO(session.date), 1), "yyyy-MM-dd");
    const nextDay = plan.sessions.filter((item) => item.date === tomorrow && item.mode !== "rest");
    const open = (id: string) => router.push(`/app/session/${id}` as any);
    const day = (date: string) => dateText(date, "EEE d MMM");
    const effort = t("app.run.effort", { effort: kind.effort });

    return (
        <>
            <Section title={t(`app.run.type.${kind.type}.name`)}>
                <View accessible accessibilityLabel={effort}>
                    <View style={styles.scale}>
                        {Array.from({ length: 10 }, (_, index) => <View key={index} style={[styles.part, { backgroundColor: index < kind.effort ? kindColor("run") : colors.secondary }]} />)}
                    </View>
                    <Text style={[type.small, { color: colors.secondaryText, marginTop: 4 }]}>{effort}</Text>
                </View>
                {(["why", "feel", "after"] as const).map((part) => (
                    <View key={part} style={{ marginTop: 14 }}>
                        <Text style={[type.strong, { color: colors.text }]}>{t(`app.run.${part}`)}</Text>
                        <Text style={[type.body, { color: colors.secondaryText }]}>{t(`app.run.type.${kind.type}.${part}`)}</Text>
                    </View>
                ))}
                {(["strides", "lighter"] as const).map((extra) => kind[extra] ? (
                    <View key={extra} style={{ marginTop: 14 }}>
                        <Text style={[type.strong, { color: colors.text }]}>{t(`app.run.${extra}`)}</Text>
                        <Text style={[type.body, { color: colors.secondaryText }]}>{t(`app.run.${extra}_text`)}</Text>
                    </View>
                ) : null)}
            </Section>

            <Section title={t("app.run.place")}>
                {goal ? (
                    <View style={{ marginBottom: 14, gap: 8 }}>
                        <Text style={[type.strong, { color: colors.text }]}>{t("app.run.goal", { goal: goalName(goal), time: goal.target_text, date: dateText(goal.target_date, "d MMM") })}</Text>
                        {goal.current !== null ? <Text style={[type.small, { color: colors.secondaryText }]}>{t("app.run.now", { time: goal.current_text })}</Text> : null}
                        <GoalTrack goal={goal} ends />
                    </View>
                ) : event && event.date >= session.date ? <Row title={t("app.run.towards")} detail={event.name} value={day(event.date)} /> : null}
                {nextDay.length ? nextDay.map((item) => <Row key={item.id} title={t("app.run.next_day")} detail={item.title} value={day(item.date)} onPress={() => open(item.id)} />)
                    : tomorrow <= plan.sessions[plan.sessions.length - 1].date ? <Row title={t("app.run.next_day")} detail={t("app.plan.rest")} value={day(tomorrow)} /> : null}
                {again ? <Row title={t("app.run.again")} detail={again.title} value={day(again.date)} onPress={() => open(again.id)} /> : null}
                {test ? <Row title={t("app.run.next_test")} detail={test.title} value={day(test.date)} onPress={() => open(test.id)} /> : null}
            </Section>
        </>
    );
}

const styles = StyleSheet.create({
    scale: { flexDirection: "row", gap: 3 },
    part: { flex: 1, height: 12, borderRadius: 3 },
});
