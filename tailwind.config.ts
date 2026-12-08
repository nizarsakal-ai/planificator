import type { Config } from "tailwindcss"

const config: Config = {
  // Apparence : le thème sombre ne s'applique qu'aux surfaces qualifiées marquées `data-appearance-scope`
  // (barre latérale, menu mobile) quand <html data-appearance="dark">. Le contenu des pages reste clair (lot 2).
  darkMode: ["variant", "&:is([data-appearance=\"dark\"] [data-appearance-scope], [data-appearance=\"dark\"] [data-appearance-scope] *)"],
  content: [
    "./pages/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./app/**/*.{ts,tsx}",
    "./src/**/*.{ts,tsx}",
  ],
  prefix: "",
  theme: {
    container: {
      center: true,
      padding: "2rem",
      screens: { "2xl": "1400px" },
    },
    extend: {
      colors: {
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        // Apparence : l'échelle slate passe par des variables (globals.css) pour que les couleurs existantes
        // s'inversent en thème sombre sans réécrire les pages. Valeurs claires = palette Tailwind d'origine.
        slate: {
          50: "rgb(var(--slate-50) / <alpha-value>)",
          100: "rgb(var(--slate-100) / <alpha-value>)",
          200: "rgb(var(--slate-200) / <alpha-value>)",
          300: "rgb(var(--slate-300) / <alpha-value>)",
          400: "rgb(var(--slate-400) / <alpha-value>)",
          500: "rgb(var(--slate-500) / <alpha-value>)",
          600: "rgb(var(--slate-600) / <alpha-value>)",
          700: "rgb(var(--slate-700) / <alpha-value>)",
          800: "rgb(var(--slate-800) / <alpha-value>)",
          900: "rgb(var(--slate-900) / <alpha-value>)",
          950: "rgb(var(--slate-950) / <alpha-value>)",
        },
        // Design violet bleuté (jetons de globals.css : Clair, Sombre, Terre)
        pf: Object.fromEntries(
          ["bg", "bg2", "card", "line", "ink", "muted", "primary", "primary-soft", "primary-ink", "accent", "accent-soft", "accent-ink",
            "plan", "plan-soft", "team", "team-soft", "hotel", "hotel-soft", "truck", "truck-soft", "doc", "doc-soft"]
            .map((name) => [name, `rgb(var(--pf-${name}) / <alpha-value>)`]),
        ),
        // Couleurs Planificator
        brand: {
          DEFAULT: "#0f3460",
          light: "#16213e",
          dark: "#1a1a2e",
        },
      },
      fontFamily: {
        display: ["var(--font-display)", "var(--font-sans)", "system-ui", "sans-serif"],
      },
      borderRadius: {
        // Charte graphique : trois rayons seulement (4, 6 et 8 px). Les anciens grands arrondis (xl, 2xl, 3xl) écrits
        // dans les pages sont ramenés à 8 px ; `rounded-full` reste réservé aux avatars et aux points d'état.
        sm: "calc(var(--radius) - 4px)",
        md: "calc(var(--radius) - 2px)",
        lg: "var(--radius)",
        xl: "var(--radius)",
        "2xl": "var(--radius)",
        "3xl": "var(--radius)",
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
}

export default config
