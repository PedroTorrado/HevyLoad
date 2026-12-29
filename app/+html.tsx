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
                {/* Lets Chrome on Android install the site as an app. */}
                <link rel="manifest" href="/manifest.json" />
                <link rel="apple-touch-icon" href="/icons/maskable-512.png" />
                <meta name="theme-color" media="(prefers-color-scheme: light)" content="#EEF2F7" />
                <meta name="theme-color" media="(prefers-color-scheme: dark)" content="#0B1118" />
                <ScrollViewStyleReset />
                <style dangerouslySetInnerHTML={{ __html: ":root{--numbers:BarlowCondensed}body{background:#EEF2F7}@media (prefers-color-scheme:dark){body{background:#0B1118}}html[data-build=hardware] svg text{text-transform:lowercase}" }} />
            </head>
            <body>{children}</body>
        </html>
    );
}
