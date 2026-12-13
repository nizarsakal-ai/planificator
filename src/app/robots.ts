import type { MetadataRoute } from "next"
import { SITE_URL } from "@/lib/seo/site"

/** Les pages à jeton (/devis-signature/) restent lisibles : elles portent « noindex ». Seule la page d'accueil et les pages légales sont à explorer ; l'application et l'API sont privées. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/mentions-legales", "/confidentialite", "/cgu"],
        // Les pages de connexion ne sont pas listées ici : elles portent « noindex », que les robots doivent pouvoir lire.
        disallow: ["/api/", "/dashboard", "/super-admin", "/mes-chantiers"],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  }
}
