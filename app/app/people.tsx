import * as Clipboard from "expo-clipboard";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform, Share, StyleSheet, View } from "react-native";
import { Text } from "../../components/text";
import { Form } from "../../components/form";
import { Button, Field, IconButton, Loading, Notice, Panel, Row, Screen, Section, type, useDateText } from "../../components/ui";
import { canInvite, createInvite, loadInvites, removeInvite, type Invite } from "../../lib/invites";
import { useThemeColor } from "../../lib/theme";

const canShare = () => Platform.OS !== "web" || (typeof navigator !== "undefined" && Boolean(navigator.share));

export default function People() {
    const { t } = useTranslation();
    const colors = useThemeColor();
    const dateText = useDateText();
    const [allowed, setAllowed] = useState<boolean | null>(null);
    const [invites, setInvites] = useState<Invite[]>([]);
    const [name, setName] = useState("");
    const [made, setMade] = useState<{ name: string; link: string } | null>(null);
    const [copied, setCopied] = useState(false);
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);

    const load = useCallback(async () => {
        const owner = await canInvite();
        if (owner) await loadInvites().then(setInvites, () => setFailed(true));
        setAllowed(owner);
    }, []);
    useEffect(() => { load(); }, [load]);

    async function change(action: () => Promise<void>) {
        setBusy(true);
        setFailed(false);
        try {
            await action();
            setInvites(await loadInvites());
        } catch {
            setFailed(true);
        }
        setBusy(false);
    }

    const invite = () => {
        const person = name.trim();
        if (!person || busy) return;
        change(async () => {
            setMade({ name: person, link: await createInvite(person) });
            setCopied(false);
            setName("");
        });
    };
    const message = made ? t("app.people.message", { link: made.link }) : "";

    if (allowed === null) return <Screen title={t("app.people.title")} back><Loading /></Screen>;
    if (!allowed) return <Screen title={t("app.people.title")} back><Notice text={t("app.people.not_allowed")} /></Screen>;

    const now = new Date().toISOString();
    const state = (item: Invite) => item.used_at ? t("app.people.joined", { date: dateText(item.used_at, "d MMM yyyy") })
        : item.expires_at < now ? t("app.people.expired")
        : t("app.people.waiting", { date: dateText(item.expires_at, "d MMM") });
    return (
        <Screen title={t("app.people.title")} back>
            <Text style={[type.body, { color: colors.secondaryText, marginTop: 8 }]}>{t("app.people.intro")}</Text>
            {made ? (
                <Panel boxed>
                    <Text style={[type.strong, { color: colors.text }]}>{t("app.people.ready", { name: made.name })}</Text>
                    <Text selectable style={[type.small, { color: colors.text, marginTop: 8 }]}>{made.link}</Text>
                    <Text style={[type.small, { color: colors.secondaryText, marginTop: 8 }]}>{t("app.people.once")}</Text>
                    <View style={styles.actions}>
                        {canShare() ? <Button label={t("app.people.share")} onPress={() => { Share.share({ message }).catch(() => { /* closed without choosing */ }); }} /> : null}
                        <Button label={t(copied ? "app.people.copied" : "app.people.copy")} kind={canShare() ? "quiet" : "primary"} onPress={async () => { await Clipboard.setStringAsync(made.link); setCopied(true); }} />
                    </View>
                </Panel>
            ) : null}
            <Section title={t("app.people.new")}>
                <Form onSubmit={invite}>
                    {(submit) => (
                        <>
                            <Field label={t("app.people.name")} value={name} onChangeText={setName} maxLength={60} autoComplete="off" onSubmitEditing={submit} />
                            <View style={{ alignItems: "flex-start", marginTop: 16 }}><Button label={t(busy ? "common.loading" : "app.people.create")} disabled={busy || !name.trim()} onPress={submit} /></View>
                        </>
                    )}
                </Form>
                {failed ? <Text accessibilityRole="alert" style={[type.strong, { color: colors.error, marginTop: 16 }]}>{t("app.people.failed")}</Text> : null}
            </Section>
            {invites.length ? (
                <Section title={t("app.people.invited")}>
                    {invites.map((item) => (
                        <View key={item.id} style={styles.person}>
                            <View style={{ flex: 1 }}><Row title={item.name} detail={state(item)} /></View>
                            {item.used_at ? null : <IconButton icon="close" label={t("app.people.cancel", { name: item.name })} disabled={busy} onPress={() => change(async () => { await removeInvite(item.id); setMade(null); })} />}
                        </View>
                    ))}
                </Section>
            ) : null}
        </Screen>
    );
}

const styles = StyleSheet.create({
    actions: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 16 },
    person: { flexDirection: "row", alignItems: "center" },
});
