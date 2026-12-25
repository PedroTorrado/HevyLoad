import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useThemeColor } from "../lib/theme";
import { LoadedBar, TextLink, type } from "./ui";

/** Frame for the pages before signing in. */
export function AuthPage({ title, text, bar = false, error, children, footer }: { title: string; text: string; bar?: boolean; error?: string; children?: ReactNode; footer?: { text?: string; label: string; route: string } }) {
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const colors = useThemeColor();
    return (
        <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.page, { paddingTop: insets.top + 40, paddingBottom: insets.bottom + 40 }]}>
                {bar ? <View style={{ marginBottom: 32 }}><LoadedBar weight={142.5} caption={false} /></View> : null}
                <Text accessibilityRole="header" style={[type.display, { color: colors.text }]}>{title}</Text>
                <Text style={[type.body, { color: colors.secondaryText, marginTop: 10, marginBottom: 10 }]}>{text}</Text>
                {children}
                {error ? <Text accessibilityRole="alert" style={[type.strong, { color: colors.error, marginTop: 16 }]}>{error}</Text> : null}
                {footer ? (
                    <View style={styles.footer}>
                        {footer.text ? <Text style={[type.body, { color: colors.secondaryText }]}>{footer.text}</Text> : null}
                        <TextLink label={footer.label} onPress={() => router.replace(footer.route as any)} />
                    </View>
                ) : null}
            </ScrollView>
        </KeyboardAvoidingView>
    );
}

const styles = StyleSheet.create({
    page: { flexGrow: 1, justifyContent: "center", width: "100%", maxWidth: 468, alignSelf: "center", paddingHorizontal: 24 },
    footer: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 8, marginTop: 28 },
});
