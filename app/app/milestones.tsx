import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { Text } from "../../components/text";
import { Button, Loading, Notice, Row, Screen, Section, type, useDateText } from "../../components/ui";
import { useThemeColor } from "../../lib/theme";
import { findRecords, loadTraining, type TrainingRecord } from "../../lib/training";

const PAGE = 40;

export default function Records() {
    const router = useRouter();
    const { t } = useTranslation();
    const colors = useThemeColor();
    const dateText = useDateText();
    const [records, setRecords] = useState<TrainingRecord[] | null>(null);
    const [failed, setFailed] = useState(false);
    const [shown, setShown] = useState(PAGE);

    const load = useCallback(async () => {
        setFailed(false);
        try {
            setRecords(findRecords(await loadTraining()));
        } catch (error) {
            console.error("Error loading records:", error);
            setFailed(true);
        }
    }, []);
    useEffect(() => { load(); }, [load]);

    const months = new Map<string, TrainingRecord[]>();
    for (const record of records?.slice(0, shown) ?? []) {
        const month = dateText(record.date, "MMMM yyyy");
        months.set(month, [...(months.get(month) ?? []), record]);
    }

    return (
        <Screen title={t("app.milestones.title")} back>
            <Text style={[type.body, { color: colors.secondaryText, marginTop: 8 }]}>{t("app.milestones.hint")}</Text>
            {!records ? (failed ? <Notice text={t("app.progress.error")} action={t("app.plan.retry")} onAction={load} /> : <Loading />) : null}
            {records?.length === 0 ? <Notice text={t("app.milestones.empty")} /> : null}
            {[...months].map(([month, items]) => (
                <Section key={month} title={month}>
                    {items.map((record) => (
                        <Row
                            key={record.id}
                            title={record.exercise}
                            detail={dateText(record.date, "EEEE d")}
                            value={`${record.weight} kg × ${record.reps}`}
                            valueDetail={record.reps > 1 ? t("app.milestones.about", { weight: record.estimate.toFixed(1) }) : undefined}
                            onPress={() => router.push(`/app/workout/${record.workout_id}` as any)}
                        />
                    ))}
                </Section>
            ))}
            {records && records.length > shown ? <View style={{ alignSelf: "flex-start", marginTop: 24 }}><Button label={t("app.milestones.older")} kind="quiet" onPress={() => setShown(shown + PAGE)} /></View> : null}
        </Screen>
    );
}
