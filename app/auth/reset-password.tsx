import { useState } from "react";
import { View } from "react-native";
import { AuthPage } from "../../components/auth-page";
import { Form } from "../../components/form";
import { Button, Field } from "../../components/ui";
import { useTranslation } from "react-i18next";
import { authErrorKey } from "../../lib/auth-error";
import { supabase } from "../../lib/supabase";
import { validatePassword } from "../../lib/validation";

export default function ResetPassword() {
    const { t } = useTranslation();
    const [password, setPassword] = useState("");
    const [confirmation, setConfirmation] = useState("");
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const [success, setSuccess] = useState(false);

    async function handleUpdatePassword() {
        setError("");
        const passwordError = validatePassword(password);
        if (passwordError) {
            setError(passwordError);
            return;
        }
        if (password !== confirmation) {
            setError(t("auth.passwordMismatch"));
            return;
        }

        setLoading(true);
        const { error: updateError } = await supabase.auth.updateUser({ password });
        setLoading(false);

        if (updateError) {
            setError(t(authErrorKey(updateError)));
            return;
        }

        const { error: signOutError } = await supabase.auth.signOut();
        if (signOutError) {
            setError(t(authErrorKey(signOutError)));
            return;
        }

        setSuccess(true);
    }

    return (
        <AuthPage title={t("auth.reset_password.title")} text={t(success ? "auth.reset_password.success" : "auth.reset_password.subtitle")} error={error} footer={{ label: t("auth.forgot_password.back_to_signin"), route: "/auth/signin" }}>
            {success ? null : (
                <Form onSubmit={handleUpdatePassword}>
                    {(submit) => (
                        <>
                            <Field label={t("auth.reset_password.new_password")} value={password} onChangeText={setPassword} secureTextEntry id="password" autoComplete="new-password" />
                            <Field label={t("auth.reset_password.confirm_password")} value={confirmation} onChangeText={setConfirmation} secureTextEntry autoComplete="new-password" onSubmitEditing={submit} />
                            <View style={{ marginTop: 24 }}><Button label={t(loading ? "common.loading" : "auth.reset_password.action")} disabled={loading} onPress={submit} /></View>
                        </>
                    )}
                </Form>
            )}
        </AuthPage>
    );
}
