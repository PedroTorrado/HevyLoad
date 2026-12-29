import * as ImagePicker from "expo-image-picker";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Image, Platform, StyleSheet, View } from "react-native";
import { Text } from "../../components/text";
import { SessionMark } from "../../components/glance";
import { Button, Choices, Field, Loading, Notice, Row, Screen, Section, TextLink, type } from "../../components/ui";
import { pickLanguage, type Language } from "../../lib/i18n";
import { canInvite } from "../../lib/invites";
import { usePreferences } from "../../lib/preferences";
import { currentUser, supabase } from "../../lib/supabase";
import { useTheme } from "../../lib/theme";
import { formatDateInput, validateDob, validateFullName } from "../../lib/validation";

export default function Profile() {
    const { t, i18n } = useTranslation();
    const router = useRouter();
    const { colors } = useTheme();
    const { plateType, setPlateType } = usePreferences();
    
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [editing, setEditing] = useState(false);
    const [failed, setFailed] = useState(false);
    const [error, setError] = useState("");
    const [fullName, setFullName] = useState("");
    const [dob, setDob] = useState("");
    const [email, setEmail] = useState("");
    const [bodyweight, setBodyweight] = useState("");
    const [gender, setGender] = useState<"male" | "female" | "other">("other");
    const [avatar, setAvatar] = useState<string | null>(null);

    const [owner, setOwner] = useState(false);

    useEffect(() => { loadProfile(); canInvite().then(setOwner, () => { /* the row stays hidden */ }); }, []);

    async function loadProfile() {
        setLoading(true);
        setFailed(false);
        try {
            const user = await currentUser();
            if (!user) return;
            setEmail(user.email ?? "");
            
            const profileRes = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
            if (profileRes.error) throw profileRes.error;

            if (profileRes.data) {
                setFullName(profileRes.data.full_name ?? "");
                setDob(profileRes.data.date_of_birth ?? "");
                setBodyweight(profileRes.data.bodyweight?.toString() ?? "");
                setGender(profileRes.data.gender ?? "other");
                setAvatar(profileRes.data.avatar_url ?? null);
            }
        } catch (e: any) {
            console.error("Load Profile failed:", e);
            setFailed(true);
        } finally {
            setLoading(false);
        }
    }

    const updateLanguage = async (language: Language) => pickLanguage(language, (await currentUser())?.id);

    async function pickImage(source: "camera" | "gallery") {
        let result;
        if (source === "camera") {
            const permission = await ImagePicker.requestCameraPermissionsAsync();
            if (!permission.granted) return;
            result = await ImagePicker.launchCameraAsync({ allowsEditing: true, aspect: [1, 1], quality: 0.5 });
        } else {
            result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, allowsEditing: true, aspect: [1, 1], quality: 0.5 });
        }
        if (!result.canceled) {
            setAvatar(result.assets[0].uri);
        }
    }

    function showImagePicker() {
        if (Platform.OS === "web") { pickImage("gallery"); return; }
        Alert.alert(t("app.profile.changePhoto"), t("app.profile.chooseSource"), [
            { text: t("app.profile.camera"), onPress: () => pickImage("camera") },
            { text: t("app.profile.gallery"), onPress: () => pickImage("gallery") },
            { text: t("common.cancel"), style: "cancel" },
        ]);
    }

    async function uploadAvatar(userId: string, uri: string) {
        const filePath = `${userId}/avatar.jpg`;
        let uploadData: Blob | FormData;

        try {
            if (Platform.OS === "web") {
                const response = await fetch(uri);
                uploadData = await response.blob();
            } else {
                const formData = new FormData();
                formData.append("file", { uri, name: "avatar.jpg", type: "image/jpeg" } as any);
                uploadData = formData;
            }

            const { error: uploadError } = await supabase.storage.from("avatars").upload(filePath, uploadData, { upsert: true, contentType: "image/jpeg" });
            if (uploadError) throw uploadError;

            const { data: urlData } = supabase.storage.from("avatars").getPublicUrl(filePath);
            return `${urlData.publicUrl}?t=${Date.now()}`;
        } catch (e) {
            console.error("Upload failed", e);
            return uri;
        }
    }

    async function saveProfile() {
        setError("");
        const nameErr = validateFullName(fullName);
        if (nameErr) { setError(nameErr); return; }
        const dobErr = validateDob(dob);
        if (dobErr) { setError(dobErr); return; }

        setSaving(true);
        try {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user) return;

            let avatarUrl = avatar;
            if (avatar && (avatar.startsWith("file") || avatar.startsWith("data:") || avatar.startsWith("content:"))) {
                avatarUrl = await uploadAvatar(user.id, avatar);
            }

            const { error: updateError } = await supabase.from("profiles").update({ 
                full_name: fullName, 
                date_of_birth: dob, 
                bodyweight: parseFloat(bodyweight) || null,
                gender: gender,
                avatar_url: avatarUrl,
            }).eq("id", user.id);

            if (updateError) {
                console.error("Profile update error:", updateError);
                setError(t("app.profile.save_failed"));
            } else { 
                setAvatar(avatarUrl); 
                setEditing(false); 
                loadProfile();
            }
        } catch (e: any) {
            console.error("Save Profile failed:", e);
            setError(t("app.profile.save_failed"));
        } finally {
            setSaving(false);
        }
    }

    async function handleSignOut() {
        await supabase.auth.signOut();
        router.replace("/auth/welcome");
    }

    if (loading) return <Screen title={t("app.profile.title")} back><Loading /></Screen>;

    const genders = (["male", "female", "other"] as const).map((value) => ({ value, label: t(`app.profile.${value}`) }));
    return (
        <Screen title={fullName || t("app.profile.title")} back action={avatar ? <Image source={{ uri: avatar }} style={styles.avatar} /> : null}>
            <Text style={[type.body, { color: colors.secondaryText }]}>{email}</Text>

            <Section title={t("app.profile.personalInfo")} action={editing || failed ? null : <TextLink label={t("app.profile.edit")} onPress={() => setEditing(true)} />}>
                {failed ? <Notice text={t("app.profile.error")} action={t("app.plan.retry")} onAction={loadProfile} /> : editing ? (
                    <>
                        <View style={{ alignItems: "flex-start" }}><Button label={t("app.profile.changePhoto")} kind="quiet" onPress={showImagePicker} /></View>
                        <Field label={t("app.profile.name")} value={fullName} onChangeText={setFullName} autoComplete="name" />
                        <Field label={t("app.profile.dob")} value={dob} onChangeText={(text) => setDob(formatDateInput(text, dob))} placeholder="DD/MM/YYYY" keyboardType="number-pad" maxLength={10} />
                        <Field label={t("app.profile.bodyweight")} value={bodyweight} onChangeText={setBodyweight} keyboardType="decimal-pad" />
                        <Text style={[type.small, { color: colors.text, fontWeight: "600", marginTop: 18 }]}>{t("app.profile.gender")}</Text>
                        <Choices value={gender} onChange={setGender} options={genders} />
                    </>
                ) : (
                    <>
                        <Row title={t("app.profile.dob")} value={dob || t("app.profile.not_set")} />
                        <Row title={t("app.profile.bodyweight")} value={bodyweight || t("app.profile.not_set")} />
                        <Row title={t("app.profile.gender")} value={genders.find((item) => item.value === gender)?.label} />
                    </>
                )}
                {error ? <Text accessibilityRole="alert" style={[type.strong, { color: colors.error, marginTop: 16 }]}>{error}</Text> : null}
                {editing ? (
                    <View style={styles.actions}>
                        <Button label={t(saving ? "app.profile.saving" : "common.save")} disabled={saving} onPress={saveProfile} />
                        <Button label={t("common.cancel")} kind="quiet" disabled={saving} onPress={() => { setEditing(false); setError(""); loadProfile(); }} />
                    </View>
                ) : null}
            </Section>

            <Section title={t("app.garmin.section")}>
                <Row title={t("app.garmin.title")} detail={t("app.garmin.row")} onPress={() => router.push("/app/garmin" as any)} />
                <Row title={t("app.claude.title")} detail={t("app.claude.row")} onPress={() => router.push("/app/claude" as any)} />
            </Section>
            {owner ? (
                <Section title={t("app.people.title")}>
                    <Row title={t("app.people.row")} detail={t("app.people.row_detail")} onPress={() => router.push("/app/people" as any)} />
                </Section>
            ) : null}
            <Section title={t("app.profile.theme")}>
                <Row title={t("app.look.title")} detail={t("app.look.row")} leading={<SessionMark mode="other" />} onPress={() => router.push("/app/look" as any)} />
            </Section>
            <Section title={t("app.profile.plate_preference")}>
                <Text style={[type.body, { color: colors.secondaryText }]}>{t("app.profile.plate_hint")}</Text>
                <Choices value={plateType} onChange={setPlateType} options={[{ value: 20, label: t("app.profile.plate_20") }, { value: 25, label: t("app.profile.plate_25") }]} />
            </Section>
            <Section title={t("app.profile.language")}>
                <Choices value={i18n.language.startsWith("pt") ? "pt" : "en"} onChange={updateLanguage} options={[{ value: "en", label: "English" }, { value: "pt", label: "Português" }]} />
            </Section>
            <View style={{ alignItems: "flex-start", marginTop: 24 }}><Button label={t("app.profile.logout")} kind="danger" onPress={handleSignOut} /></View>
        </Screen>
    );
}

const styles = StyleSheet.create({
    avatar: { width: 56, height: 56, borderRadius: 28 },
    actions: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 20 },
});
