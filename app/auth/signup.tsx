import * as ImagePicker from "expo-image-picker";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Image, Platform, View } from "react-native";
import { AuthPage } from "../../components/auth-page";
import { Form } from "../../components/form";
import { Button, Field } from "../../components/ui";
import { useTranslation } from "react-i18next";
import { supabase } from "../../lib/supabase";
import { formatDateInput, isValidEmail, validateDob, validateFullName, validatePassword } from "../../lib/validation";

export default function SignUp() {
    const router = useRouter();
    const { t } = useTranslation();
    const [fullName, setFullName] = useState("");
    const [dob, setDob] = useState("");
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [avatar, setAvatar] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");

    async function pickFromGallery() {
        const result = await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ImagePicker.MediaTypeOptions.Images,
            allowsEditing: true,
            aspect: [1, 1],
            quality: 0.5,
        });
        if (!result.canceled) setAvatar(result.assets[0].uri);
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
                formData.append("file", {
                    uri,
                    name: `avatar.jpg`,
                    type: `image/jpeg`,
                } as any);
                uploadData = formData;
            }

            const { error } = await supabase.storage
                .from("avatars")
                .upload(filePath, uploadData, { upsert: true, contentType: "image/jpeg" });

            if (error) throw error;

            const { data: urlData } = supabase.storage.from("avatars").getPublicUrl(filePath);
            return `${urlData.publicUrl}?t=${Date.now()}`;
        } catch (e) {
            console.error("Avatar upload failed", e);
            return null;
        }
    }

    async function handleSignUp() {
        setError("");

        const nameErr = validateFullName(fullName);
        if (nameErr) { setError(nameErr); return; }

        const dobErr = validateDob(dob);
        if (dobErr) { setError(dobErr); return; }

        if (!isValidEmail(email)) { setError(t("auth.signin.invalidEmail")); return; }

        const pwErr = validatePassword(password);
        if (pwErr) { setError(pwErr); return; }

        setLoading(true);

        const { data, error } = await supabase.auth.signUp({
            email,
            password,
            options: {
                data: {
                    full_name: fullName,
                    date_of_birth: dob,
                },
            },
        });

        if (error) {
            setError(error.message);
            setLoading(false);
            return;
        }

        if (data.user && avatar) {
            const avatarUrl = await uploadAvatar(data.user.id, avatar);
            if (avatarUrl) {
                await supabase.from("profiles").update({ avatar_url: avatarUrl }).eq("id", data.user.id);
            }
        }

        setLoading(false);
        router.replace("/app/dashboard");
    }

    return (
        <AuthPage title={t("auth.signup.title")} text={t("auth.signup.subtitle")} error={error} footer={{ text: t("auth.signup.footer"), label: t("auth.signup.footerAction"), route: "/auth/signin" }}>
            <Form onSubmit={handleSignUp}>
                {(submit) => (
                    <>
                        <Field label={t("auth.signup.fullName")} value={fullName} onChangeText={setFullName} autoComplete="name" />
                        <Field label={t("auth.signup.dob")} value={dob} onChangeText={(text) => setDob(formatDateInput(text, dob))} keyboardType="number-pad" maxLength={10} />
                        <Field label={t("auth.signin.email")} value={email} onChangeText={setEmail} autoCapitalize="none" id="email" autoComplete="email" keyboardType="email-address" />
                        <Field label={t("auth.signup.password")} value={password} onChangeText={setPassword} secureTextEntry id="password" autoComplete="new-password" />
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 14, marginTop: 20 }}>
                            {avatar ? <Image source={{ uri: avatar }} style={{ width: 48, height: 48, borderRadius: 24 }} /> : null}
                            <Button label={t(avatar ? "app.profile.changePhoto" : "auth.signup.photo")} kind="quiet" onPress={pickFromGallery} />
                        </View>
                        <View style={{ marginTop: 24 }}><Button label={t(loading ? "common.loading" : "auth.signup.action")} disabled={loading} onPress={submit} /></View>
                    </>
                )}
            </Form>
        </AuthPage>
    );
}
