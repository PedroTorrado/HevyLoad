import { addDays, parseISO } from "date-fns";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Text } from "../../components/text";
import { ActivityCalendar } from "../../components/activity-calendar";
import { Board, IconButton, Loading, Notice, Panel, Screen, Section, type, useDateText, useIsPhone } from "../../components/ui";
import { Dots, MiniBars, Race, Tile, Tiles, WeekdayBubbles, YearWheel } from "../../components/year-graphs";
import { useThemeColor } from "../../lib/theme";
import { loadTraining, type TrainingWorkout } from "../../lib/training";
import { hoursText as hours, summarizeYear, trainingYears } from "../../lib/year-stats";

/** The year in pictures: numbers and one or two words, no sentences. */
export default function YearPage() {
    const router = useRouter();
    const { year: asked } = useLocalSearchParams<{ year?: string }>();
    const { t, i18n } = useTranslation();
    const colors = useThemeColor();
    const dateText = useDateText();
    const phone = useIsPhone();
    const [workouts, setWorkouts] = useState<TrainingWorkout[] | null>(null);
    const [failed, setFailed] = useState(false);
    const [picked, setPicked] = useState(0);

    const load = useCallback(async () => {
        setFailed(false);
        try {
            setWorkouts(await loadTraining());
        } catch (error) {
            console.error("Error loading the year:", error);
            setFailed(true);
        }
    }, []);
    useFocusEffect(useCallback(() => { load(); }, [load]));

    const years = useMemo(() => trainingYears(workouts ?? []), [workouts]);
    const year = picked || years.find((item) => String(item) === asked) || years[0];
    const stats = useMemo(() => workouts && year ? summarizeYear(workouts, year) : null, [workouts, year]);

    if (!workouts || !stats) {
        return (
            <Screen title={t("app.year.title")} back={phone}>
                {failed ? <Notice text={t("app.progress.error")} action={t("app.plan.retry")} onAction={load} />
                    : workouts ? <Notice text={t("app.progress.empty")} action={t("app.today.add")} onAction={() => router.push("/app/import" as any)} /> : <Loading />}
            </Screen>
        );
    }

    const number = (value: number) => value.toLocaleString(i18n.language, { maximumFractionDigits: value < 100 ? 1 : 0 });
    const open = (id: string) => () => router.push(`/app/workout/${id}` as any);
    const place = years.indexOf(year);
    const short = (date: string) => dateText(date, "d MMM");
    const monthly = (key: "tonnes" | "km" | "records", color: string) => stats.months.map((month) => [{ value: month[key], color }]);
    /** Any Monday will do: only the names of the days are used. */
    const names = Array.from({ length: 7 }, (_, index) => dateText(addDays(parseISO("2024-01-01"), index), "EEEE"));
    const difference = stats.before === null ? 0 : stats.workouts - stats.before;
    const kinds = [{ key: "other", color: colors.tint, minutes: stats.minutes - stats.runMinutes }, { key: "run", color: colors.run, minutes: stats.runMinutes }];

    return (
        <Screen
            wide
            back={phone}
            title={t("app.year.title")}
            action={
                <View style={styles.years}>
                    <IconButton icon="chevron-back" label={t("app.year.earlier")} disabled={place === years.length - 1} onPress={() => setPicked(years[place + 1])} />
                    <Text style={[type.count, { color: colors.text }]}>{year}</Text>
                    <IconButton icon="chevron-forward" label={t("app.year.later")} disabled={place === 0} onPress={() => setPicked(years[place - 1])} />
                </View>
            }
        >
            <Board>
                <Panel>
                    <YearWheel
                        key={year}
                        year={year}
                        weeks={stats.weeks}
                        total={stats.workouts}
                        label={t("app.year.workouts", { count: stats.workouts })}
                        hours={hours}
                        summary={`${stats.workouts} ${t("app.year.workouts", { count: stats.workouts })}, ${hours(stats.minutes)}`}
                    />
                    <View style={styles.legend}>
                        {kinds.map((kind) => (
                            <View key={kind.key} style={styles.legendItem}>
                                <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: kind.color }} />
                                <Text style={[type.small, { color: colors.text }]}>{t(`app.year.${kind.key}`)}</Text>
                            </View>
                        ))}
                    </View>
                </Panel>
                <Tiles column="right">
                    <Tile value={`${Math.round(stats.minutes / 60)} h`} label={t("app.year.training")}>
                        <MiniBars parts={stats.months.map((month) => [{ value: month.other, color: colors.tint }, { value: month.run, color: colors.run }])} />
                    </Tile>
                    <Tile value={`${number(stats.tonnes)} t`} label={t("app.year.lifted")}><MiniBars parts={monthly("tonnes", colors.tint)} /></Tile>
                    <Tile value={`${number(stats.runKm)} km`} label={t("app.year.ran")}><MiniBars parts={monthly("km", colors.run)} /></Tile>
                    <Tile value={number(stats.records)} label={t("app.progress.records")} onPress={() => router.push("/app/milestones" as any)}><MiniBars parts={monthly("records", colors.success)} /></Tile>
                </Tiles>
                {stats.runningBefore ? (
                    <Section column="right" title={t("app.year.versus", { year: year - 1 })} action={<Text style={[type.figure, { color: difference > 0 ? colors.success : colors.text }]}>{difference > 0 ? "+" : difference < 0 ? "−" : ""}{Math.abs(difference)}</Text>}>
                        <Race now={stats.running} before={stats.runningBefore} year={year} />
                    </Section>
                ) : null}
                <Section title={t("app.year.weekday")}><WeekdayBubbles counts={stats.weekdays} names={names} /></Section>
                <Tiles column="all">
                    <Tile value={t("app.recovery.days", { count: stats.streak.days })} label={t("app.year.streak")}><Dots count={stats.streak.days} color={colors.shape} /></Tile>
                    <Tile value={hours(stats.bestWeek.minutes)} label={`${t("app.year.best_week")}, ${short(stats.bestWeek.monday)}`}>
                        <MiniBars height={32} parts={stats.bestWeek.days.map((day) => [{ value: day.other, color: colors.tint }, { value: day.run, color: colors.run }])} />
                    </Tile>
                    <Tile value={hours(stats.longest.minutes)} label={`${t("app.year.longest")}, ${short(stats.longest.date)}`} onPress={open(stats.longest.id)} />
                    {stats.longestRun ? <Tile value={`${number(stats.longestRun.km)} km`} label={`${t("app.year.longest_run")}, ${short(stats.longestRun.date)}`} onPress={open(stats.longestRun.id)} /> : null}
                </Tiles>
                <Section column="all" title={t("app.progress.days")} action={<Text style={[type.figure, { color: colors.text }]}>{stats.days}</Text>}><ActivityCalendar year={year} training={workouts} /></Section>
            </Board>
        </Screen>
    );
}

const styles = StyleSheet.create({
    years: { flexDirection: "row", alignItems: "center" },
    legend: { flexDirection: "row", justifyContent: "center", gap: 20, marginTop: 8 },
    legendItem: { flexDirection: "row", alignItems: "center", gap: 7 },
});
