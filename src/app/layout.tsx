import type { Metadata, Viewport } from "next";
import "./globals.css";
import { THEME_SCRIPT } from "@/components/theme";

export const metadata: Metadata = {
  title: { default: "recruited.tools", template: "%s · recruited.tools" },
  description: "Hire from a conversation. Know who wrote the answers.",
  appleWebApp: { capable: true, title: "Recruited", statusBarStyle: "default" },
  icons: { apple: "/pwa/icon/180" },
};

// viewport-fit=cover lets the phone tab bar reach the bottom edge and pad
// itself past the home indicator; the browser bar takes the page's own colour.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f3f4f6" },
    { media: "(prefers-color-scheme: dark)", color: "#0e0f12" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap"
        />
      </head>
      <body className="min-h-screen">{children}</body>
    </html>
  );
}
