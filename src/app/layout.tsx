import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { AppPreferencesProvider } from "@/components/providers/app-preferences-provider";
import { AuthProvider } from "@/components/providers/auth-provider";
import { RuntimeTelemetryAndPwa } from "@/components/providers/runtime-telemetry-and-pwa";
import "./globals.css";

const jakarta = localFont({
  src: "./fonts/plus-jakarta-sans.woff2",
  weight: "400 800",
  style: "normal",
  variable: "--font-jakarta",
  display: "swap",
});

const naskh = localFont({
  src: "./fonts/noto-naskh-arabic.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-naskh",
  display: "swap",
  preload: false,
});

const nastaliq = localFont({
  src: "./fonts/noto-nastaliq-urdu.woff2",
  weight: "400 700",
  style: "normal",
  variable: "--font-nastaliq",
  display: "swap",
  preload: false,
});

const BOOT_PREFERENCES_SCRIPT = `(function(){try{var r=document.documentElement;var t=localStorage.getItem("khata-theme");if(t==="light"){r.classList.remove("dark");}else if(t==="dark"){r.classList.add("dark");}var l=localStorage.getItem("khata-lang");if(l==="urdu"){r.dir="rtl";r.lang="ur";}else if(l==="roman"){r.dir="ltr";r.lang="en";}}catch(e){}})();`;

export const metadata: Metadata = {
  title: "Khata Agent — Munshi Voice Udhaar Ledger",
  description:
    "Voice-first AI udhaar khata assistant for Pakistani shopkeepers in Urdu, Roman Urdu, and Punjabi.",
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/icons/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon.ico", sizes: "16x16 32x32 48x48" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Munshi Khata",
  },
};

export const viewport: Viewport = {
  themeColor: "#09090B",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      dir="ltr"
      className={`dark ${jakarta.variable} ${naskh.variable} ${nastaliq.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: BOOT_PREFERENCES_SCRIPT }} />
      </head>
      <body className="min-h-dvh bg-background text-foreground antialiased selection:bg-emerald-500/30">
        <RuntimeTelemetryAndPwa />
        <AppPreferencesProvider>
          <AuthProvider>{children}</AuthProvider>
        </AppPreferencesProvider>
      </body>
    </html>
  );
}
