import { Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

const NONE = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * Room to leave for the phone's status bar and gesture bar. A browser already keeps the page clear of them,
 * yet some (DuckDuckGo on Android) still report their size, so on the web they are ignored.
 */
export function useInsets() {
    const insets = useSafeAreaInsets();
    return Platform.OS === "web" ? NONE : insets;
}
