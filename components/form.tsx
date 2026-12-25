import { useRef, type ReactNode } from "react";
import { Platform } from "react-native";

/**
 * On the web this is a real form, so browsers and password managers offer to fill and save logins.
 * Children get `submit`, for the button and for the keyboard's Go key.
 */
export function Form({ onSubmit, children }: { onSubmit: () => void; children: (submit: () => void) => ReactNode }) {
    const form = useRef<HTMLFormElement>(null);
    if (Platform.OS !== "web") return <>{children(onSubmit)}</>;
    return (
        <form ref={form} method="post" noValidate onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>
            {children(() => form.current?.requestSubmit())}
        </form>
    );
}
