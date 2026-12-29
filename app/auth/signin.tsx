import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { AuthPage } from "../../components/auth-page";
import { SignInForm } from "../../components/signin-form";
import { TextLink } from "../../components/ui";

export default function SignIn() {
    const router = useRouter();
    const { t } = useTranslation();
    return (
        <AuthPage title={t("auth.signin.title")} text={t("auth.signin.subtitle")}>
            <SignInForm onDone={() => router.replace("/app/dashboard")} />
            <View style={{ marginTop: 14 }}><TextLink label={t("auth.signin.forgot")} onPress={() => router.push("/auth/forgot-password")} /></View>
        </AuthPage>
    );
}
