import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../../components/text";
import { Field, Loading, Notice, Row, Screen, Section, type } from "../../components/ui";
import { currentUser, supabase } from "../../lib/supabase";
import { useThemeColor } from "../../lib/theme";

interface Exercise {
    id: string;
    name: string;
    muscle_group: string | null;
    sets: { count: number }[];
}

export default function Exercises() {
    const router = useRouter();
    const { t } = useTranslation();
    const colors = useThemeColor();
    const [exercises, setExercises] = useState<Exercise[] | null>(null);
    const [starred, setStarred] = useState<string[]>([]);
    const [search, setSearch] = useState("");
    const [message, setMessage] = useState("");

    const load = useCallback(async () => {
        setMessage("");
        try {
            const user = await currentUser();
            if (!user) return;
            const [list, profile] = await Promise.all([
                supabase.from("exercises").select("id, name, muscle_group, sets(count)").eq("user_id", user.id),
                supabase.from("profiles").select("featured_exercise_ids").eq("id", user.id).maybeSingle(),
            ]);
            if (list.error) throw list.error;
            if (profile.error) throw profile.error;
            setStarred(profile.data?.featured_exercise_ids ?? []);
            setExercises((list.data as Exercise[]).sort((a, b) => count(b) - count(a) || a.name.localeCompare(b.name)));
        } catch (error) {
            console.error("Error loading exercises:", error);
            setMessage(t("app.exercises.error"));
        }
    }, [t]);
    useFocusEffect(useCallback(() => { load(); }, [load]));

    async function toggleStar(id: string) {
        const next = starred.includes(id) ? starred.filter((item) => item !== id) : [...starred, id];
        const user = await currentUser();
        if (!user) return;
        const { error } = await supabase.from("profiles").update({ featured_exercise_ids: next }).eq("id", user.id);
        if (error) setMessage(t("app.exercises.star_error"));
        else setStarred(next);
    }

    const query = search.trim().toLowerCase();
    const found = (exercises ?? []).filter((exercise) => `${exercise.name} ${exercise.muscle_group ?? ""}`.toLowerCase().includes(query));
    const groups = [
        { title: t("app.exercises.starred"), items: found.filter((exercise) => starred.includes(exercise.id)) },
        { title: t("app.exercises.others"), items: found.filter((exercise) => !starred.includes(exercise.id)) },
    ].filter((group) => group.items.length);

    return (
        <Screen title={t("app.exercises.title")} back>
            <Field label={t("app.exercises.search")} value={search} onChangeText={setSearch} autoCorrect={false} />
            {message && exercises ? <Text accessibilityRole="alert" style={[type.strong, { color: colors.error, marginTop: 16 }]}>{message}</Text> : null}
            {!exercises ? (message ? <Notice text={message} action={t("app.plan.retry")} onAction={load} /> : <Loading />) : null}
            {exercises && !found.length ? (
                query
                    ? <Notice text={t("app.exercises.no_results")} action={t("app.exercises.clear")} onAction={() => setSearch("")} />
                    : <Notice text={t("app.exercises.no_exercises")} action={t("app.today.add")} onAction={() => router.push("/app/import" as any)} />
            ) : null}
            {groups.map((group) => (
                <Section key={group.title} title={group.title}>
                    {group.items.map((exercise) => {
                        const on = starred.includes(exercise.id);
                        return (
                            <View key={exercise.id} style={styles.line}>
                                <View style={{ flex: 1 }}>
                                    <Row title={exercise.name} detail={exercise.muscle_group} value={t("app.today.sets", { count: count(exercise) })} onPress={() => router.push(`/app/exercise/${exercise.id}` as any)} />
                                </View>
                                <Pressable
                                    accessibilityRole="button"
                                    accessibilityLabel={t(on ? "app.exercises.unstar" : "app.exercises.star", { name: exercise.name })}
                                    onPress={() => toggleStar(exercise.id)}
                                    style={styles.star}
                                >
                                    <Ionicons name={on ? "star" : "star-outline"} size={20} color={on ? colors.text : colors.secondaryText} />
                                </Pressable>
                            </View>
                        );
                    })}
                </Section>
            ))}
        </Screen>
    );
}

function count(exercise: Exercise) {
    return exercise.sets?.[0]?.count ?? 0;
}

const styles = StyleSheet.create({
    line: { flexDirection: "row", alignItems: "center" },
    star: { width: 44, height: 44, marginRight: -10, alignItems: "center", justifyContent: "center" },
});
