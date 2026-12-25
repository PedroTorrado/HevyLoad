import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { AuthPage } from "../../components/auth-page";
import { Button } from "../../components/ui";

export default function Welcome() {
    const router = useRouter();
    const { t } = useTranslation();
    return (
        <AuthPage bar title={t("auth.welcome.title")} text={t("auth.welcome.subtitle")}>
            <View style={{ gap: 12, marginTop: 20 }}>
                <Button label={t("auth.welcome.signin")} onPress={() => router.push("/auth/signin")} />
                <Button label={t("auth.welcome.signup")} kind="quiet" onPress={() => router.push("/auth/signup")} />
            </View>
        </AuthPage>
    );
}
