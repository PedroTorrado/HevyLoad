import { ScrollViewStyleReset } from "expo-router/html";
import type { PropsWithChildren } from "react";

/** The page around the web app. It matches the device's theme, so dark mode doesn't open with a white flash. */
export default function Html({ children }: PropsWithChildren) {
    return (
        <html lang="en">
            <head>
                <meta charSet="utf-8" />
                <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
                <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no" />
                <ScrollViewStyleReset />
                <style dangerouslySetInnerHTML={{ __html: "body{background:#fff}@media (prefers-color-scheme:dark){body{background:#000}}" }} />
            </head>
            <body>{children}</body>
        </html>
    );
}
