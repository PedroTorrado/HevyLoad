import { useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { AuthPage } from "../../components/auth-page";
import { Form } from "../../components/form";
import { Button, Field, TextLink } from "../../components/ui";
import { useTranslation } from "react-i18next";
import { supabase } from "../../lib/supabase";
import { isValidEmail } from "../../lib/validation";

export default function SignIn() {
    const router = useRouter();
    const { t } = useTranslation();
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");

    async function handleSignIn() {
        setError("");
        if (!isValidEmail(email)) { 
          setError(t("auth.signin.invalidEmail")); 
          return; 
        }
        setLoading(true);

        const { error } = await supabase.auth.signInWithPassword({ email, password });

        setLoading(false);
        if (error) setError(error.message);
        else router.replace("/app/dashboard");
    }

    return (
        <AuthPage title={t("auth.signin.title")} text={t("auth.signin.subtitle")} error={error} footer={{ text: t("auth.signin.footer"), label: t("auth.signin.footerAction"), route: "/auth/signup" }}>
            <Form onSubmit={handleSignIn}>
                {(submit) => (
                    <>
                        <Field label={t("auth.signin.email")} value={email} onChangeText={setEmail} autoCapitalize="none" id="email" autoComplete="username" keyboardType="email-address" />
                        <Field label={t("auth.signin.password")} value={password} onChangeText={setPassword} secureTextEntry id="password" autoComplete="current-password" onSubmitEditing={submit} />
                        <View style={{ marginTop: 24 }}><Button label={t(loading ? "common.loading" : "auth.signin.action")} disabled={loading} onPress={submit} /></View>
                    </>
                )}
            </Form>
            <View style={{ marginTop: 14 }}><TextLink label={t("auth.signin.forgot")} onPress={() => router.push("/auth/forgot-password")} /></View>
        </AuthPage>
    );
}
