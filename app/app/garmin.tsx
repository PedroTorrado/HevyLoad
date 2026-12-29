import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useRouter } from "expo-router";
import { Linking, StyleSheet, View } from "react-native";
import { Text } from "../../components/text";
import { Button, Field, Loading, Notice, Screen, type } from "../../components/ui";
import { supabase } from "../../lib/supabase";
import { useThemeColor } from "../../lib/theme";

/** Where scripts/serve-web.js answers, for when the app was opened from somewhere else. */
const APP_ADDRESS = process.env.EXPO_PUBLIC_APP_ADDRESS;

type Status = "loading" | "unavailable" | "forbidden" | "disconnected" | "code" | "connected";
/** `daily` means the server fetches runs by itself. */
type Reply = { status: Status | "error"; reason?: string; daily?: boolean };

async function ask(method: "GET" | "POST" | "DELETE", path = "", body?: object): Promise<Reply | null> {
    const { data: { session } } = await supabase.auth.getSession();
    try {
        const response = await fetch(`/api/garmin${path}`, {
            method,
            headers: { Authorization: `Bearer ${session?.access_token ?? ""}`, ...(body && { "Content-Type": "application/json" }) },
            body: body && JSON.stringify(body),
        });
        // Other addresses answer with a page of the app, not with the service.
        return response.headers.get("content-type")?.includes("application/json") ? await response.json() : null;
    } catch {
        return null;
    }
}

export default function Garmin() {
    const router = useRouter();
    const { t } = useTranslation();
    const colors = useThemeColor();
    const [status, setStatus] = useState<Status>("loading");
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const [daily, setDaily] = useState(false);
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [code, setCode] = useState("");

    const show = useCallback((reply: Reply | null, onError: Status) => {
        if (!reply) return setStatus("unavailable");
        if (reply.daily !== undefined) setDaily(reply.daily);
        setError(reply.status === "error" ? reply.reason ?? "failed" : "");
        setStatus(reply.reason === "forbidden" ? "forbidden" : reply.status === "error" ? onError : reply.status);
    }, []);
    const load = useCallback(async () => show(await ask("GET"), "disconnected"), [show]);
    useEffect(() => { load(); }, [load]);

    async function send(method: "POST" | "DELETE", path?: string, body?: object) {
        setBusy(true);
        setError("");
        const reply = await ask(method, path, body);
        setPassword("");
        setCode("");
        show(reply, method === "DELETE" ? "connected" : "disconnected");
        setBusy(false);
    }

    const connect = () => { if (!busy && email.trim() && password) send("POST", "/login", { email, password }); };
    const confirm = () => { if (!busy && code.trim()) send("POST", "/code", { code }); };
    const text = [type.body, { color: colors.secondaryText }];

    return (
        <Screen title={t("app.garmin.title")} back>
            {status === "loading" ? <Loading /> : null}
            {status === "unavailable" ? (
                <>
                    <Notice text={t("app.garmin.unavailable")} action={APP_ADDRESS && t("app.garmin.open")} onAction={() => Linking.openURL(`${APP_ADDRESS}/app/garmin`)} />
                    <View style={styles.actions}><Button label={t("app.garmin.retry")} kind="quiet" onPress={() => { setStatus("loading"); load(); }} /></View>
                </>
            ) : null}
            {error ? <Text accessibilityRole="alert" style={[type.strong, { color: colors.error, marginTop: 16 }]}>{t(`app.garmin.error.${error}`)}</Text> : null}

            {status === "disconnected" ? (
                <>
                    <Text style={[...text, { marginTop: 8 }]}>{t(daily ? "app.garmin.intro_daily" : "app.garmin.intro")}</Text>
                    <Field label={t("app.garmin.email")} value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="off" keyboardType="email-address" />
                    <Field label={t("app.garmin.password")} value={password} onChangeText={setPassword} secureTextEntry autoComplete="off" onSubmitEditing={connect} />
                    <Text style={[...text, { marginTop: 14 }]}>{t("app.garmin.privacy")}</Text>
                    <View style={styles.actions}><Button label={t(busy ? "app.garmin.connecting" : "app.garmin.connect")} disabled={busy || !email.trim() || !password} onPress={connect} /></View>
                </>
            ) : null}
            {status === "code" ? (
                <>
                    <Text style={[...text, { marginTop: 8 }]}>{t("app.garmin.code_hint")}</Text>
                    <Field label={t("app.garmin.code")} value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" onSubmitEditing={confirm} />
                    <View style={styles.actions}>
                        <Button label={t(busy ? "app.garmin.connecting" : "app.garmin.confirm")} disabled={busy || !code.trim()} onPress={confirm} />
                        <Button label={t("app.garmin.restart")} kind="quiet" disabled={busy} onPress={() => { setError(""); setStatus("disconnected"); }} />
                    </View>
                </>
            ) : null}
            {status === "connected" ? (
                <>
                    <Text style={[type.strong, { color: colors.text, marginTop: 16 }]}>{t("app.garmin.connected")}</Text>
                    <Text style={text}>{t(daily ? "app.garmin.connected_hint_daily" : "app.garmin.connected_hint")}</Text>
                    <View style={styles.actions}><Button label={t("app.recovery.open")} onPress={() => router.push("/app/recovery" as any)} /></View>
                    <Text style={[...text, { marginTop: 36 }]}>{t("app.garmin.disconnect_hint")}</Text>
                    <View style={styles.actions}><Button label={t("app.garmin.disconnect")} kind="danger" disabled={busy} onPress={() => send("DELETE")} /></View>
                </>
            ) : null}
        </Screen>
    );
}

const styles = StyleSheet.create({
    actions: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 20 },
});
