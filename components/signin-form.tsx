import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { supabase } from "../lib/supabase";
import { useThemeColor } from "../lib/theme";
import { isValidEmail } from "../lib/validation";
import { Form } from "./form";
import { Button, Field, type } from "./ui";

export function SignInForm({ onDone }: { onDone?: () => void }) {
    const { t } = useTranslation();
    const colors = useThemeColor();
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");

    async function signIn() {
        setError("");
        if (!isValidEmail(email)) return setError(t("auth.signin.invalidEmail"));
        setLoading(true);
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        setLoading(false);
        if (error) setError(error.message);
        else onDone?.();
    }

    return (
        <>
            <Form onSubmit={signIn}>
                {(submit) => (
                    <>
                        <Field label={t("auth.signin.email")} value={email} onChangeText={setEmail} autoCapitalize="none" id="email" autoComplete="username" keyboardType="email-address" />
                        <Field label={t("auth.signin.password")} value={password} onChangeText={setPassword} secureTextEntry id="password" autoComplete="current-password" onSubmitEditing={submit} />
                        <View style={{ marginTop: 24 }}><Button label={t(loading ? "common.loading" : "auth.signin.action")} disabled={loading} onPress={submit} /></View>
                    </>
                )}
            </Form>
            {error ? <Text accessibilityRole="alert" style={[type.strong, { color: colors.error, marginTop: 16 }]}>{error}</Text> : null}
        </>
    );
}
