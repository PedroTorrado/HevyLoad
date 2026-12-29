import { useState } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { Text } from "./text";
import { authErrorKey } from "../lib/auth-error";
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
    /** A translation key. */
    const [problem, setProblem] = useState("");

    async function signIn() {
        setProblem("");
        if (!isValidEmail(email)) return setProblem("auth.signin.invalidEmail");
        if (!password) return setProblem("auth.error.no_password");
        setLoading(true);
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        setLoading(false);
        if (error) setProblem(authErrorKey(error));
        else onDone?.();
    }

    const emailProblem = problem === "auth.signin.invalidEmail", passwordProblem = ["auth.error.credentials", "auth.error.no_password"].includes(problem);
    return (
        <Form onSubmit={signIn}>
            {(submit) => (
                <>
                    <Field label={t("auth.signin.email")} value={email} onChangeText={setEmail} autoCapitalize="none" id="email" autoComplete="username" keyboardType="email-address" error={emailProblem ? t(problem) : undefined} />
                    <Field label={t("auth.signin.password")} value={password} onChangeText={setPassword} secureTextEntry id="password" autoComplete="current-password" onSubmitEditing={submit} error={passwordProblem ? t(problem) : undefined} />
                    {problem && !emailProblem && !passwordProblem ? <Text accessibilityRole="alert" style={[type.strong, { color: colors.error, marginTop: 16 }]}>{t(problem)}</Text> : null}
                    <View style={{ marginTop: 24 }}><Button label={t(loading ? "common.loading" : "auth.signin.action")} disabled={loading} onPress={submit} /></View>
                </>
            )}
        </Form>
    );
}
