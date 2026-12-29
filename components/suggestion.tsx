import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useHardware } from "../lib/hardware";
import { Text } from "./text";
import type { PlanChange } from "../lib/plan";
import { useThemeColor } from "../lib/theme";
import { ChangeLines } from "./plan-parts";
import { Button, type, useDateText } from "./ui";

/** One suggestion to accept or decline: what changes, why, and what it is based on. */
export function Suggestion({ change, title, busy, onDecide }: { change: PlanChange; title: string; busy: boolean; onDecide: (action: "accept" | "reject") => void }) {
    const { t } = useTranslation();
    const colors = useThemeColor();
    const hardware = useHardware();
    const dateText = useDateText();
    const { summary, workout, workout_date: date } = change.evidence ?? {};
    const evidence = typeof summary === "string" ? summary
        : [workout, typeof date === "string" ? dateText(date, "d MMMM") : null].filter((part) => typeof part === "string").join(", ");
    return (
        <View style={[styles.box, { backgroundColor: colors.suggestion }, hardware?.panel]}>
            <Text accessibilityRole="header" style={[type.heading, { color: colors.text }]}>{title}</Text>
            <ChangeLines change={change} />
            <Text style={[type.body, { color: colors.text, marginTop: 14 }]}>{change.reason}</Text>
            {evidence ? <Text style={[type.small, { color: colors.secondaryText, marginTop: 4 }]}>{t("app.plan.evidence", { text: evidence })}</Text> : null}
            <View style={styles.actions}>
                <Button label={t("app.plan.accept")} disabled={busy} onPress={() => onDecide("accept")} />
                <Button label={t("app.plan.decline")} kind="quiet" disabled={busy} onPress={() => onDecide("reject")} />
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    box: { borderRadius: 14, padding: 18, marginTop: 14 },
    actions: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 18 },
});
