import type { MetadataRoute } from "next"
import { SITE_URL, SITEMAP_PATHS } from "@/lib/seo/site"

export default function sitemap(): MetadataRoute.Sitemap {
  return SITEMAP_PATHS.map((path) => ({
    url: `${SITE_URL}${path === "/" ? "" : path}`,
    changeFrequency: path === "/" ? "monthly" : "yearly",
    priority: path === "/" ? 1 : 0.3,
  }))
}
