import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { Text } from "../../components/text";
import { AuthPage } from "../../components/auth-page";
import { Button, type } from "../../components/ui";
import { useThemeColor } from "../../lib/theme";

export default function Welcome() {
    const router = useRouter();
    const { t } = useTranslation();
    const colors = useThemeColor();
    return (
        <AuthPage bar title={t("auth.welcome.title")} text={t("auth.welcome.subtitle")}>
            <View style={{ gap: 12, marginTop: 20 }}>
                <Button label={t("auth.welcome.signin")} onPress={() => router.push("/auth/signin")} />
                <Text style={[type.body, { color: colors.secondaryText }]}>{t("auth.welcome.invited")}</Text>
            </View>
        </AuthPage>
    );
}
