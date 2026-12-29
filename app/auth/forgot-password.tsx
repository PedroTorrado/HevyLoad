import { useState } from "react";
import { Platform, View } from "react-native";
import { AuthPage } from "../../components/auth-page";
import { Form } from "../../components/form";
import { Button, Field } from "../../components/ui";
import * as Linking from "expo-linking";
import { useTranslation } from "react-i18next";
import { authErrorKey } from "../../lib/auth-error";
import { supabase } from "../../lib/supabase";
import { isValidEmail } from "../../lib/validation";

export default function ForgotPassword() {
    const { t } = useTranslation();
    const [email, setEmail] = useState("");
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const [success, setSuccess] = useState(false);

    async function handleReset() {
        setError("");
        if (!isValidEmail(email)) {
            setError(t("auth.signin.invalidEmail"));
            return;
        }
        setLoading(true);

        const redirectTo = Platform.OS === "web"
            ? `${window.location.origin}/auth/reset-password`
            : Linking.createURL("auth/reset-password");
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
            redirectTo,
        });

        setLoading(false);
        if (error) setError(t(authErrorKey(error)));
        else setSuccess(true);
    }

    return (
        <AuthPage title={t("auth.forgot_password.title")} text={t(success ? "auth.forgot_password.success" : "auth.forgot_password.subtitle")} error={error} footer={{ label: t("auth.forgot_password.back_to_signin"), route: "/auth/signin" }}>
            {success ? null : (
                <Form onSubmit={handleReset}>
                    {(submit) => (
                        <>
                            <Field label={t("auth.signin.email")} value={email} onChangeText={setEmail} autoCapitalize="none" id="email" autoComplete="email" keyboardType="email-address" onSubmitEditing={submit} />
                            <View style={{ marginTop: 24 }}><Button label={t(loading ? "common.loading" : "auth.forgot_password.action")} disabled={loading} onPress={submit} /></View>
                        </>
                    )}
                </Form>
            )}
        </AuthPage>
    );
}
