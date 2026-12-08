import type { Metadata, Viewport } from "next"
import { Manrope } from "next/font/google"
import { SessionProvider } from "next-auth/react"
import { Toaster } from "sonner"
import { auth } from "@/auth"
import { ServiceWorkerUpdater } from "@/components/ServiceWorkerUpdater"
import { appearanceBootScript } from "@/lib/appearance/appearance"
import { MotionProvider } from "@/components/motion/MotionProvider"
import { SITE_URL } from "@/lib/seo/site"
import "./globals.css"
import "leaflet/dist/leaflet.css"

// Police du design violet bleuté : Manrope (texte et titres), variables CSS pour Tailwind (`font-display`).
const manrope = Manrope({ subsets: ["latin"], variable: "--font-sans", display: "swap" })

export const metadata: Metadata = {
  // SEO : base des URL absolues (canonical, Open Graph). Domaine canonique « www ».
  metadataBase: new URL(SITE_URL),
  title: {
    default: "Planificator",
    template: "%s | Planificator",
  },
  description: "Gestion de planning d'équipes et de chantiers",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Planificator",
    startupImage: "/apple-touch-icon.png",
  },
  icons: {
    icon: [
      { url: "/favicon-32x32.png", sizes: "32x32", type: "image/png" },
      { url: "/icons/icon-192x192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: [
      { url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ],
  },
}

export const viewport: Viewport = {
  themeColor: "#5062e6",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
}

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const session = await auth()

  return (
    // suppressHydrationWarning : le script d'apparence pose `data-appearance` avant l'hydratation.
    <html lang="fr" suppressHydrationWarning>
      <head>
        {/* Apparence : applique le thème mémorisé (par utilisateur, sur cet appareil) avant le premier rendu. */}
        <script dangerouslySetInnerHTML={{ __html: appearanceBootScript(session?.user?.id) }} />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta name="apple-mobile-web-app-title" content="Planificator" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
      </head>
      <body className={`${manrope.className} ${manrope.variable} [--font-display:var(--font-sans)]`}>
        <SessionProvider session={session}>
          <ServiceWorkerUpdater />
          <MotionProvider>{children}</MotionProvider>
          {/* Messages en haut : décalés sous la barre d'état iOS (heure, encoche), sinon illisibles. */}
          <Toaster
            position="top-right"
            richColors
            closeButton
            offset={{ top: "calc(env(safe-area-inset-top, 0px) + 24px)" }}
            mobileOffset={{ top: "calc(env(safe-area-inset-top, 0px) + 16px)" }}
          />
        </SessionProvider>
      </body>
    </html>
  )
}
