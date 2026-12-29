import type { OAuthAuthorizationDetails, Session } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { Text } from "../../components/text";
import { AuthPage } from "../../components/auth-page";
import { SignInForm } from "../../components/signin-form";
import { Button, Loading, TextLink, type } from "../../components/ui";
import { supabase } from "../../lib/supabase";
import { useThemeColor } from "../../lib/theme";

/** Access is only ever handed to Claude: any app can register itself with Supabase under any name. */
function isClaude(address: string) {
    try {
        const url = new URL(address);
        return url.origin === "https://claude.ai" && url.pathname === "/api/mcp/auth_callback";
    } catch {
        return false;
    }
}

type State = "loading" | "signin" | "ask" | "leaving" | "expired" | "refused";

/** Supabase sends people here when Claude asks to connect to their HevyLoad account. */
export default function Consent() {
    const { t } = useTranslation();
    const colors = useThemeColor();
    const [session, setSession] = useState<Session | null | undefined>(undefined);
    const [state, setState] = useState<State>("loading");
    const [request, setRequest] = useState<OAuthAuthorizationDetails | null>(null);
    const [busy, setBusy] = useState(false);
    const userId = session?.user.id;

    useEffect(() => {
        supabase.auth.getSession().then(({ data }) => setSession(data.session));
        const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
        return () => subscription.unsubscribe();
    }, []);

    useEffect(() => {
        if (session === undefined) return;
        const id = new URLSearchParams(window.location.search).get("authorization_id");
        if (!id) return setState("expired");
        if (!userId) return setState("signin");
        let current = true;
        setState("loading");
        supabase.auth.oauth.getAuthorizationDetails(id).then(({ data, error }) => {
            if (!current) return;
            if (error || !data) return setState("expired");
            if ("authorization_id" in data) {
                setRequest(data);
                setState(isClaude(data.redirect_uri) ? "ask" : "refused");
            } else leave(data.redirect_url); // approved before
        }).catch(() => { if (current) setState("expired"); });
        return () => { current = false; };
        // Only who is signed in matters here, not each refresh of their session.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [session === undefined, userId]);

    function leave(address: string) {
        if (!isClaude(address)) return setState("refused");
        setState("leaving");
        window.location.replace(address);
    }

    async function decide(approve: boolean) {
        if (!request || busy) return;
        setBusy(true);
        const { oauth } = supabase.auth;
        const { data, error } = await (approve ? oauth.approveAuthorization : oauth.denyAuthorization)(request.authorization_id, { skipBrowserRedirect: true });
        setBusy(false);
        if (error || !data) setState("expired");
        else leave(data.redirect_url);
    }

    const line = (key: string) => <Text key={key} style={[type.body, { color: colors.text }]}>{t(`auth.consent.${key}`)}</Text>;

    if (state === "loading" || state === "leaving") return <View style={{ flex: 1 }}><Loading /></View>;
    if (state === "signin") return <AuthPage title={t("auth.consent.title")} text={t("auth.consent.signin")}><SignInForm /></AuthPage>;
    if (state !== "ask" || !request) return <AuthPage title={t(`auth.consent.${state}_title`)} text={t(`auth.consent.${state}`)} footer={{ label: t("auth.consent.home"), route: "/app/dashboard" }} />;
    return (
        <AuthPage title={t("auth.consent.title")} text={t("auth.consent.intro", { email: request.user.email })}>
            <View style={{ gap: 12, marginTop: 14 }}>
                {["read", "save", "suggest", "leaves", "stop"].map(line)}
                <Text style={[type.strong, { color: colors.text }]}>{t("auth.consent.warning")}</Text>
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 24 }}>
                <Button label={t("auth.consent.allow")} disabled={busy} onPress={() => decide(true)} />
                <Button label={t("auth.consent.deny")} kind="quiet" disabled={busy} onPress={() => decide(false)} />
            </View>
            <View style={{ marginTop: 18 }}><TextLink label={t("auth.consent.switch")} onPress={() => supabase.auth.signOut({ scope: "local" })} /></View>
        </AuthPage>
    );
}
