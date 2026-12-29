import * as Clipboard from "expo-clipboard";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform, StyleSheet, TextInput, View } from "react-native";
import { Text } from "../../components/text";
import { Button, Screen, Section, type, useDateText } from "../../components/ui";
import { PLAN_REQUEST } from "../../lib/plan-request";
import { extractJsonFromResponse, validateImportedProgram, type CalendarProgram, type ImportedCalendarProgram } from "../../lib/program-calendar";
import { currentUser, supabase } from "../../lib/supabase";
import { useThemeColor } from "../../lib/theme";

const sameText = (a: string, b: string) => a.trim().toLowerCase().replace(/\s+/g, " ") === b.trim().toLowerCase().replace(/\s+/g, " ");

async function savePlan(plan: ImportedCalendarProgram, replaceId?: string) {
    const user = await currentUser();
    if (!user) throw new Error("Signed out");
    let previous: { session_date: string; title: string; status: string; completion_notes: string | null; completed_at: string | null }[] = [];
    if (replaceId) {
        const { data, error } = await supabase.from("calendar_sessions")
            .select("session_date, title, status, completion_notes, completed_at").eq("program_id", replaceId).neq("status", "planned");
        if (error) throw error;
        previous = data ?? [];
    }
    const { data: program, error } = await supabase.from("calendar_programs").insert({
        user_id: user.id, name: plan.name, mode: plan.mode, start_date: plan.start_date, duration_weeks: plan.duration_weeks, source_prompt: "", definition: plan,
    }).select("id").single();
    if (error) throw error;
    const rows = plan.sessions.map((session) => {
        const sameDay = previous.filter((old) => old.session_date === session.date);
        const done = sameDay.find((old) => sameText(old.title, session.title)) ?? sameDay[0];
        return {
            user_id: user.id, program_id: program.id, session_date: session.date, mode: session.mode, title: session.title, details: session.details ?? {},
            status: done?.status ?? "planned", completion_notes: done?.completion_notes ?? null, completed_at: done?.completed_at ?? null,
        };
    });
    const events = (plan.events ?? []).map(({ date, ...event }) => ({ ...event, event_date: date, user_id: user.id, program_id: program.id }));
    try {
        if (events.length) {
            const { error: eventsError } = await supabase.from("calendar_program_events").insert(events);
            if (eventsError) throw eventsError;
        }
        if (rows.length) {
            const { error: sessionError } = await supabase.from("calendar_sessions").insert(rows);
            if (sessionError) throw sessionError;
        }
        // The goals come from the plan's test days and its events.
        const { error: goalsError } = await supabase.rpc("plan_derive_targets", { p_program_id: program.id, p_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" });
        if (goalsError) throw goalsError;
    } catch (failure) {
        // Don't leave half a plan behind.
        await supabase.from("calendar_programs").delete().eq("id", program.id);
        throw failure;
    }
    if (replaceId) {
        const { error: deleteError } = await supabase.from("calendar_programs").delete().eq("id", replaceId);
        if (deleteError) throw deleteError;
    }
}

export default function PlanFile() {
    const { t } = useTranslation();
    const colors = useThemeColor();
    const dateText = useDateText();
    const [programs, setPrograms] = useState<CalendarProgram[]>([]);
    const [contents, setContents] = useState("");
    const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
    const [busy, setBusy] = useState(false);
    const [similar, setSimilar] = useState<{ plan: ImportedCalendarProgram; existing: CalendarProgram } | null>(null);
    const [deleting, setDeleting] = useState<string | null>(null);

    const load = useCallback(async () => {
        const user = await currentUser();
        if (!user) return;
        const { data, error } = await supabase.from("calendar_programs").select("*").eq("user_id", user.id).eq("is_archived", false).order("start_date", { ascending: false });
        if (error) {
            console.error("Error loading plans:", error);
            setMessage({ text: t("app.plan.error"), error: true });
        } else setPrograms(data as CalendarProgram[]);
    }, [t]);
    useFocusEffect(useCallback(() => { load(); }, [load]));

    async function run(action: () => Promise<string | null>) {
        setBusy(true);
        setMessage(null);
        try {
            const text = await action();
            if (text) setMessage({ text, error: false });
        } catch (error) {
            console.error("Plan file error:", error);
            setMessage({ text: t("app.plan_file.failed"), error: true });
        } finally {
            setBusy(false);
        }
    }

    async function chooseFile() {
        const result = await DocumentPicker.getDocumentAsync({ type: ["application/json", "text/json", "text/plain"], copyToCacheDirectory: true });
        const file = result.canceled ? null : result.assets?.[0];
        if (!file) return;
        await run(async () => {
            const text = Platform.OS === "web" ? await (await fetch(file.uri)).text() : await new File(file.uri).text();
            setContents(text);
            if (!text.trim()) setMessage({ text: t("app.plan_file.empty_file"), error: true });
            return null;
        });
    }

    async function copyRequest() {
        await run(async () => {
            await Clipboard.setStringAsync(PLAN_REQUEST);
            return t("app.plan_file.copied");
        });
    }

    async function finish(plan: ImportedCalendarProgram, replaceId?: string) {
        await run(async () => {
            await savePlan(plan, replaceId);
            setSimilar(null);
            setContents("");
            await load();
            return t("app.plan_file.imported", { name: plan.name, count: plan.sessions.length });
        });
    }

    async function importPlan() {
        let result: ReturnType<typeof validateImportedProgram>;
        try {
            result = validateImportedProgram(extractJsonFromResponse(contents));
        } catch (error) {
            result = { program: null, error: error instanceof Error ? error.message : "" };
        }
        if (!result.program) {
            setMessage({ text: t("app.plan_file.invalid", { reason: result.error }), error: true });
            return;
        }
        const plan = result.program;
        const existing = programs.find((program) => sameText(program.name, plan.name) && program.start_date === plan.start_date);
        if (existing) setSimilar({ plan, existing });
        else await finish(plan);
    }

    async function exportPlan(program: CalendarProgram) {
        await run(async () => {
            const { data, error } = await supabase.from("calendar_sessions")
                .select("session_date, mode, title, details, status, completion_notes, completed_at").eq("program_id", program.id).order("session_date");
            if (error) throw error;
            const { data: events, error: eventsError } = await supabase.from("calendar_program_events")
                .select("name, date:event_date, location, category, target").eq("program_id", program.id).order("event_date");
            if (eventsError) throw eventsError;
            const json = JSON.stringify({
                name: program.name, mode: program.mode, start_date: program.start_date, duration_weeks: program.duration_weeks,
                events, overview: program.definition?.overview,
                sessions: (data ?? []).map(({ session_date, ...session }) => ({ date: session_date, ...session })),
            }, null, 2);
            if (Platform.OS === "web") {
                const link = document.createElement("a");
                link.href = URL.createObjectURL(new Blob([json], { type: "application/json" }));
                link.download = `${program.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "plan"}.json`;
                link.click();
                setTimeout(() => URL.revokeObjectURL(link.href), 1000);
            } else setContents(json);
            return null;
        });
    }

    async function deletePlan(program: CalendarProgram) {
        await run(async () => {
            const { error } = await supabase.from("calendar_programs").delete().eq("id", program.id);
            if (error) throw error;
            setDeleting(null);
            await load();
            return t("app.plan_file.deleted", { name: program.name });
        });
    }

    return (
        <Screen title={t("app.plan_file.title")} back>
            {message ? <Text accessibilityRole="alert" style={[type.strong, { color: message.error ? colors.error : colors.text, marginTop: 16 }]}>{message.text}</Text> : null}
            <Section title={t("app.plan_file.import")}>
                <Text style={[type.body, { color: colors.secondaryText }]}>{t("app.plan_file.import_hint")}</Text>
                <View style={styles.actions}>
                    <Button label={t("app.plan_file.copy")} kind="quiet" onPress={copyRequest} />
                </View>
                <TextInput
                    multiline
                    accessibilityLabel={t("app.plan_file.paste")}
                    placeholder={t("app.plan_file.paste")}
                    placeholderTextColor={colors.secondaryText}
                    value={contents}
                    onChangeText={(text) => { setContents(text); setSimilar(null); }}
                    style={[styles.input, { color: colors.text, borderColor: colors.control }]}
                />
                {similar ? (
                    <View style={[styles.notice, { backgroundColor: colors.suggestion }]}>
                        <Text style={[type.strong, { color: colors.text }]}>{t("app.plan_file.similar", { name: similar.existing.name, date: dateText(similar.existing.start_date, "d MMMM yyyy") })}</Text>
                        <Text style={[type.body, { color: colors.text }]}>{t("app.plan_file.replace_hint")}</Text>
                        <View style={styles.actions}>
                            <Button label={t("app.plan_file.replace")} disabled={busy} onPress={() => finish(similar.plan, similar.existing.id)} />
                            <Button label={t("app.plan_file.keep")} kind="quiet" disabled={busy} onPress={() => finish(similar.plan)} />
                            <Button label={t("app.plan_file.cancel")} kind="quiet" onPress={() => setSimilar(null)} />
                        </View>
                    </View>
                ) : (
                    <View style={styles.actions}>
                        <Button label={t(busy ? "app.plan_file.adding" : "app.plan_file.add")} disabled={busy || !contents.trim()} onPress={importPlan} />
                        <Button label={t("app.plan_file.choose")} kind="quiet" disabled={busy} onPress={chooseFile} />
                    </View>
                )}
            </Section>
            <Section title={t("app.plan_file.yours")}>
                {programs.length ? programs.map((program) => (
                    <View key={program.id} style={[styles.program, { borderTopColor: colors.border }]}>
                        <Text style={[type.strong, { color: colors.text }]}>{program.name}</Text>
                        <Text style={[type.small, { color: colors.secondaryText }]}>{t("app.plan_file.detail", { weeks: program.duration_weeks, date: dateText(program.start_date, "d MMMM yyyy") })}</Text>
                        {deleting === program.id ? (
                            <>
                                <Text style={[type.body, { color: colors.text, marginTop: 12 }]}>{t("app.plan_file.confirm", { name: program.name })}</Text>
                                <View style={styles.actions}>
                                    <Button label={t("app.plan_file.confirm_yes")} kind="danger" disabled={busy} onPress={() => deletePlan(program)} />
                                    <Button label={t("app.plan_file.cancel")} kind="quiet" onPress={() => setDeleting(null)} />
                                </View>
                            </>
                        ) : (
                            <View style={styles.actions}>
                                <Button label={t("app.plan_file.export")} kind="quiet" disabled={busy} onPress={() => exportPlan(program)} />
                                <Button label={t("app.plan_file.delete")} kind="danger" disabled={busy} onPress={() => setDeleting(program.id)} />
                            </View>
                        )}
                    </View>
                )) : <Text style={[type.body, { color: colors.secondaryText }]}>{t("app.plan_file.none")}</Text>}
            </Section>
        </Screen>
    );
}

const styles = StyleSheet.create({
    input: { minHeight: 140, borderWidth: 1, borderRadius: 14, padding: 12, marginTop: 14, fontSize: 16, textAlignVertical: "top" },
    actions: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 14 },
    notice: { borderRadius: 16, padding: 20, marginTop: 14, gap: 6 },
    program: { borderTopWidth: 1, paddingVertical: 16 },
});
