import type { OAuthGrant } from "@supabase/supabase-js";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { Text } from "../../components/text";
import { Button, Loading, Row, Screen, Section, type, useDateText } from "../../components/ui";
import { publicAddress } from "../../lib/address";
import { supabase } from "../../lib/supabase";
import { useThemeColor } from "../../lib/theme";

export default function Claude() {
    const { t } = useTranslation();
    const colors = useThemeColor();
    const dateText = useDateText();
    const [grants, setGrants] = useState<OAuthGrant[] | null>(null);
    const [failed, setFailed] = useState(false);
    const [busy, setBusy] = useState(false);
    const address = publicAddress();

    const load = useCallback(async () => {
        const { data, error } = await supabase.auth.oauth.listGrants();
        setFailed(Boolean(error));
        setGrants(data ?? []);
    }, []);
    useEffect(() => { load(); }, [load]);

    async function disconnect() {
        setBusy(true);
        // Claude registers again each time it connects, so there can be more than one.
        for (const grant of grants ?? []) await supabase.auth.oauth.revokeGrant({ clientId: grant.client.id });
        await load();
        setBusy(false);
    }

    const text = [type.body, { color: colors.secondaryText }];
    return (
        <Screen title={t("app.claude.title")} back>
            <Text style={[...text, { marginTop: 8 }]}>{t("app.claude.intro")}</Text>
            <Section title={t("app.claude.connect")}>
                <Text style={text}>{t(address ? "app.claude.steps" : "app.claude.local")}</Text>
                {address ? <Text selectable style={[type.strong, { color: colors.text, marginTop: 12 }]}>{`${address}/mcp`}</Text> : null}
            </Section>
            {address ? (
                <Section title={t("app.claude.access")}>
                    {!grants ? <Loading /> : null}
                    {failed ? <Text accessibilityRole="alert" style={text}>{t("app.claude.failed")}</Text> : null}
                    {grants && !failed && !grants.length ? <Text style={text}>{t("app.claude.none")}</Text> : null}
                    {grants?.map((grant) => <Row key={grant.client.id} title={grant.client.name} detail={t("app.claude.since", { date: dateText(grant.granted_at, "d MMM yyyy") })} />)}
                    {grants?.length ? (
                        <View style={{ alignItems: "flex-start", gap: 14, marginTop: 12 }}>
                            <Text style={text}>{t("app.claude.disconnect_hint")}</Text>
                            <Button label={t("app.claude.disconnect")} kind="danger" disabled={busy} onPress={disconnect} />
                        </View>
                    ) : null}
                </Section>
            ) : null}
        </Screen>
    );
}
