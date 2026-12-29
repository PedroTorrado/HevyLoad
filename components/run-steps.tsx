import { Ionicons } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, Text, View } from "react-native";
import { describeStep, describeSteps, type RunStep, type RunSteps } from "../cloudflare/run-steps.mjs";
import { garminProblem, garminState, sendToGarmin, type GarminSendResult } from "../lib/garmin-workouts";
import type { PlanSession } from "../lib/plan";
import { useKindColor, useThemeColor } from "../lib/theme";
import { Button, type, useDateText } from "./ui";

/** A run's steps: the whole run in a sentence, then each part. Running is drawn in the running colour, the rest in grey. */
export function StepList({ steps }: { steps: RunSteps }) {
    const { i18n } = useTranslation();
    const colors = useThemeColor();
    const kindColor = useKindColor();
    const row = (step: RunStep, key: number) => (
        <View key={key} style={styles.step}>
            <View style={[styles.mark, { backgroundColor: step.type === "run" ? kindColor("run") : colors.control }]} />
            <Text style={[type.body, { flex: 1, color: colors.text }]}>{describeStep(step, i18n.language)}</Text>
        </View>
    );
    return (
        <View style={{ marginTop: 14 }}>
            <Text style={[type.strong, { color: colors.text, marginBottom: 6 }]}>{describeSteps(steps, i18n.language)}</Text>
            {steps.map((step, index) => step.type === "repeat" ? (
                <View key={index} style={styles.repeat}>
                    <Text style={[type.strong, styles.count, { color: colors.text }]}>{step.count} ×</Text>
                    <View style={{ flex: 1 }}>{step.steps.map(row)}</View>
                </View>
            ) : row(step, index))}
        </View>
    );
}

/** Sends a run to Garmin, but only after a second, separate yes. */
export function GarminSend({ session }: { session: PlanSession }) {
    const { t, i18n } = useTranslation();
    const colors = useThemeColor();
    const dateText = useDateText();
    const [state, setState] = useState<"none" | "sent" | "changed" | null>(null);
    const [asking, setAsking] = useState(false);
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<GarminSendResult | null>(null);
    const problem = garminProblem(session), possible = !problem;

    useEffect(() => {
        let current = true;
        setAsking(false);
        setResult(null);
        if (possible) garminState(session).then((value) => { if (current) setState(value); }, () => { if (current) setState("none"); });
        return () => { current = false; };
    }, [session, possible]);

    if (problem === "outdated") return <Text style={[type.small, { color: colors.text, marginTop: 14 }]}>{t("app.send.outdated")}</Text>;
    if (problem || !state) return null;

    async function send() {
        setBusy(true);
        const answer = await sendToGarmin(session);
        setBusy(false);
        setAsking(false);
        setResult(answer);
        if (answer === "sent" || answer === "old_left") setState("sent");
    }

    if (asking) {
        return (
            <View style={[styles.ask, { backgroundColor: colors.suggestion }]}>
                <Text style={[type.strong, { color: colors.text }]}>{t("app.send.ask", { date: dateText(session.date, "EEEE d MMMM") })}</Text>
                <Text style={[type.body, { color: colors.text, marginTop: 6 }]}>{session.title}</Text>
                <Text style={[type.body, { color: colors.text }]}>{describeSteps(session.details!.run_steps!, i18n.language)}</Text>
                {state !== "none" ? <Text style={[type.small, { color: colors.secondaryText, marginTop: 6 }]}>{t("app.send.replaces")}</Text> : null}
                <View style={styles.actions}>
                    <Button label={t(busy ? "app.send.sending" : "app.send.yes")} disabled={busy} onPress={send} />
                    <Button label={t("app.send.cancel")} kind="quiet" disabled={busy} onPress={() => setAsking(false)} />
                </View>
            </View>
        );
    }
    const failed = result && result !== "sent";
    return (
        <View style={{ marginTop: 14 }}>
            {state === "sent" ? (
                <View style={styles.sent}>
                    <Ionicons name="checkmark-circle" size={22} color={colors.success} />
                    <Text accessibilityLiveRegion="polite" style={[type.strong, { flex: 1, color: colors.text }]}>{t("app.send.sent")}</Text>
                </View>
            ) : state === "changed" ? <Text style={[type.small, { color: colors.text }]}>{t("app.send.changed")}</Text> : null}
            {failed ? <Text accessibilityRole="alert" style={[type.small, { color: result === "old_left" ? colors.text : colors.error, marginTop: 4 }]}>{t(`app.send.result.${result}`)}</Text> : null}
            <View style={[styles.actions, { marginTop: 10 }]}>
                <Button label={t(state === "none" ? "app.send.send" : "app.send.again")} kind={state === "sent" ? "quiet" : undefined} onPress={() => { setResult(null); setAsking(true); }} />
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    step: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 30 },
    mark: { width: 6, height: 20, borderRadius: 3 },
    repeat: { flexDirection: "row", alignItems: "center", gap: 12, marginVertical: 4 },
    count: { fontVariant: ["tabular-nums"] },
    ask: { borderRadius: 14, padding: 18, marginTop: 14 },
    sent: { flexDirection: "row", alignItems: "center", gap: 8 },
    actions: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 16 },
});
