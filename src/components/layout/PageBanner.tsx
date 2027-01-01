import type { CSSProperties, ReactNode } from "react"
import Image from "next/image"
import {
  BarChart3, BedDouble, Boxes, Building2, Calculator, Calendar, CalendarCheck, CalendarClock, CalendarDays, CalendarOff,
  Camera, ClipboardCheck, ClipboardList, Clock, FilePenLine, FileText, FolderLock, FolderOpen, GanttChart, HardHat,
  FileUp, Layers, LayoutDashboard, Library, Mail, MapPin, Megaphone, PackageCheck, PenTool, PiggyBank, PlugZap,
  Printer, Radar, Receipt, ScanLine, Settings, ShoppingCart, Lightbulb, Store, Target, TreePalm, Truck, Undo2, User,
  UserCheck, Users, UsersRound, Wallet, Workflow, Wrench,
  type LucideIcon,
} from "@/components/icons/icones"
import { cn } from "@/lib/utils"

/**
 * Bandeau de page commun (modèle : la page Employés). Le fond est la couleur principale du mode d'apparence actif
 * (jeton `pf-primary` : Clair, Sombre ou Terre) ; chaque page y ajoute son thème : une photo, ou à défaut une grande
 * icône en filigrane, un motif et une teinte de module. Le décor est purement décoratif (`aria-hidden`) ; le titre
 * est le vrai `<h1>` de la page.
 */

type Motif = "points" | "grille" | "lignes" | "cercles" | "colonnes" | "damier" | "rayures"
type Teinte = "accent" | "plan" | "team" | "hotel" | "truck" | "doc"

const TRAIT = "rgb(255 255 255 / 0.13)"

const MOTIFS: Record<Motif, CSSProperties> = {
  points: { backgroundImage: `radial-gradient(${TRAIT} 1.5px, transparent 1.6px)`, backgroundSize: "16px 16px" },
  grille: {
    backgroundImage: `linear-gradient(${TRAIT} 1px, transparent 1px), linear-gradient(90deg, ${TRAIT} 1px, transparent 1px)`,
    backgroundSize: "26px 26px",
  },
  lignes: { backgroundImage: `repeating-linear-gradient(135deg, ${TRAIT} 0 2px, transparent 2px 14px)` },
  cercles: { backgroundImage: `repeating-radial-gradient(circle at 82% 50%, ${TRAIT} 0 1.5px, transparent 1.5px 20px)` },
  colonnes: { backgroundImage: `repeating-linear-gradient(90deg, ${TRAIT} 0 10px, transparent 10px 28px)` },
  damier: {
    backgroundImage: `repeating-conic-gradient(${TRAIT} 0% 25%, transparent 0% 50%)`,
    backgroundSize: "28px 28px",
  },
  rayures: { backgroundImage: `repeating-linear-gradient(0deg, ${TRAIT} 0 6px, transparent 6px 22px)` },
}

interface BannerTheme {
  icon: LucideIcon
  motif: Motif
  /** Teinte de module (réservée : le bandeau reste dans la couleur principale du thème). */
  teinte: Teinte
  /** Photo libre déjà présente dans `public/images` (remplace icône et motif). */
  image?: { src: string; position: string }
}

/** Photo de bandeau générée pour la page (`public/images/banners`), cadrée sur le sujet, à droite. */
function photo(name: string, position = "object-[70%_45%]") {
  return { src: `/images/banners/${name}.jpg`, position }
}

/** Un thème par page du menu : photo du sujet, ou à défaut icône, motif et teinte de module. */
export const PAGE_BANNER_THEMES = {
  employes: { icon: Users, motif: "points", teinte: "team", image: { src: "/images/employees/employees-hero.jpg", position: "object-[78%_35%]" } },
  dashboard: { icon: LayoutDashboard, motif: "damier", teinte: "accent", image: photo("dashboard") },
  rapports: { icon: ClipboardList, motif: "colonnes", teinte: "plan", image: photo("rapports") },
  chantiers: { icon: HardHat, motif: "lignes", teinte: "hotel", image: photo("chantiers") },
  photosEngins: { icon: Camera, motif: "cercles", teinte: "truck", image: photo("photos-engins") },
  vehicules: { icon: Truck, motif: "rayures", teinte: "truck", image: photo("vehicules") },
  stock: { icon: Boxes, motif: "damier", teinte: "hotel", image: photo("stock") },
  achats: { icon: ShoppingCart, motif: "points", teinte: "accent", image: photo("achats") },
  materiel: { icon: Wrench, motif: "grille", teinte: "truck", image: photo("materiel") },
  logements: { icon: BedDouble, motif: "points", teinte: "hotel", image: photo("logements") },
  reserves: { icon: ClipboardCheck, motif: "lignes", teinte: "accent", image: photo("reserves") },
  planning: { icon: Calendar, motif: "grille", teinte: "plan", image: photo("planning-tableau") },
  gantt: { icon: GanttChart, motif: "rayures", teinte: "plan", image: photo("gantt") },
  calendrier: { icon: CalendarDays, motif: "damier", teinte: "plan", image: photo("calendrier") },
  personnel: { icon: UsersRound, motif: "points", teinte: "plan", image: photo("personnel") },
  monPlanning: { icon: CalendarClock, motif: "grille", teinte: "accent", image: photo("mon-planning") },
  planningEquipe: { icon: ClipboardList, motif: "grille", teinte: "team", image: photo("planning-equipe") },
  equipes: { icon: Layers, motif: "lignes", teinte: "team", image: photo("equipes") },
  absences: { icon: CalendarOff, motif: "cercles", teinte: "team", image: photo("absences") },
  pointages: { icon: MapPin, motif: "cercles", teinte: "accent", image: photo("pointages") },
  notesDeFrais: { icon: Receipt, motif: "lignes", teinte: "doc", image: photo("notes-de-frais") },
  prePaie: { icon: CalendarCheck, motif: "colonnes", teinte: "team", image: photo("pre-paie") },
  documentsRh: { icon: FolderLock, motif: "rayures", teinte: "doc", image: photo("documents-rh") },
  clients: { icon: UserCheck, motif: "points", teinte: "accent", image: photo("clients") },
  consultations: { icon: Mail, motif: "lignes", teinte: "plan", image: photo("consultations") },
  pipeline: { icon: Target, motif: "cercles", teinte: "hotel", image: photo("pipeline", "object-[70%_50%]") },
  opportunites: { icon: Radar, motif: "cercles", teinte: "plan", image: photo("opportunites", "object-[70%_60%]") },
  bibliotheque: { icon: Library, motif: "colonnes", teinte: "hotel", image: photo("bibliotheque", "object-[70%_55%]") },
  indicateurs: { icon: BarChart3, motif: "colonnes", teinte: "accent", image: photo("indicateurs") },
  devis: { icon: FilePenLine, motif: "rayures", teinte: "accent", image: photo("devis", "object-[70%_60%]") },
  bonsDeCommande: { icon: ClipboardList, motif: "damier", teinte: "doc", image: photo("bons-de-commande", "object-[70%_30%]") },
  bonsDeLivraison: { icon: PackageCheck, motif: "lignes", teinte: "truck", image: photo("bons-de-livraison", "object-[70%_55%]") },
  factures: { icon: FileText, motif: "rayures", teinte: "doc", image: photo("factures", "object-[70%_80%]") },
  avoirs: { icon: Undo2, motif: "points", teinte: "doc", image: photo("avoirs", "object-[70%_50%]") },
  comptabilite: { icon: Calculator, motif: "grille", teinte: "accent", image: photo("comptabilite", "object-[70%_65%]") },
  facturesFournisseurs: { icon: ScanLine, motif: "grille", teinte: "doc", image: photo("factures-fournisseurs") },
  budgets: { icon: PiggyBank, motif: "colonnes", teinte: "hotel", image: photo("budgets", "object-[70%_70%]") },
  parametres: { icon: Settings, motif: "damier", teinte: "plan", image: photo("parametres", "object-[70%_50%]") },
  mesAbsences: { icon: TreePalm, motif: "cercles", teinte: "hotel", image: photo("mes-absences", "object-[70%_65%]") },
  mesNotesDeFrais: { icon: Wallet, motif: "lignes", teinte: "hotel", image: photo("mes-notes-de-frais", "object-[70%_75%]") },
  pointage: { icon: Clock, motif: "cercles", teinte: "team", image: photo("pointage", "object-[70%_70%]") },
  mesDocuments: { icon: FolderOpen, motif: "rayures", teinte: "team", image: photo("mes-documents", "object-[70%_70%]") },
  profil: { icon: User, motif: "points", teinte: "doc", image: photo("profil", "object-[70%_40%]") },
  assistant: { icon: Lightbulb, motif: "points", teinte: "plan", image: photo("assistant", "object-[70%_60%]") },
  boutique: { icon: Store, motif: "damier", teinte: "accent", image: photo("boutique") },
  depotFactures: { icon: FileUp, motif: "lignes", teinte: "doc", image: photo("depot-factures", "object-[70%_60%]") },
  marketing: { icon: Megaphone, motif: "cercles", teinte: "hotel", image: photo("marketing", "object-[70%_55%]") },
  automatisations: { icon: Workflow, motif: "grille", teinte: "team", image: photo("automatisations") },
  connecteurs: { icon: PlugZap, motif: "points", teinte: "truck", image: photo("connecteurs") },
  imprimerie: { icon: Printer, motif: "rayures", teinte: "hotel", image: photo("imprimerie", "object-[70%_50%]") },
  studioDocuments: { icon: PenTool, motif: "grille", teinte: "doc", image: photo("studio-documents", "object-[70%_50%]") },
  entreprises: { icon: Building2, motif: "colonnes", teinte: "truck", image: photo("entreprises", "object-[70%_70%]") },
} satisfies Record<string, BannerTheme>

export type PageBannerTheme = keyof typeof PAGE_BANNER_THEMES

export function PageBanner({
  theme, title, subtitle, eyebrow, leading, className,
}: {
  theme: PageBannerTheme
  title: ReactNode
  subtitle?: ReactNode
  /** Petite ligne au-dessus du titre (ex. la date sur le tableau de bord). */
  eyebrow?: ReactNode
  /** Élément placé avant le texte (ex. le logo de la société sur le tableau de bord). */
  leading?: ReactNode
  className?: string
}) {
  const { icon: Icon, motif, image }: BannerTheme = PAGE_BANNER_THEMES[theme]
  return (
    <section className={cn("relative isolate flex min-h-28 items-center overflow-hidden rounded-lg bg-pf-primary sm:min-h-32 lg:min-h-36", className)}>
      {/* Décor — purement décoratif ; le texte reste du vrai HTML */}
      <div aria-hidden="true" className="absolute inset-0 -z-10">
        {image ? (
          <>
            <Image
              src={image.src}
              alt=""
              fill
              priority
              sizes="(min-width: 768px) calc(100vw - 16rem), 100vw"
              className={cn("object-cover", image.position)}
            />
            <div className="absolute inset-0 bg-gradient-to-r from-pf-primary/95 via-pf-primary/75 to-pf-primary/10 sm:via-pf-primary/60 sm:to-transparent" />
          </>
        ) : (
          <>
            <div className="absolute inset-0 [mask-image:linear-gradient(to_right,transparent_30%,black)]" style={MOTIFS[motif]} />
            <div className="absolute inset-0 bg-gradient-to-r from-black/30 via-black/10 to-transparent" />
            <Icon strokeWidth={1.25} className="absolute -right-3 top-1/2 h-32 w-32 -translate-y-1/2 text-white/20 sm:right-6 sm:h-40 sm:w-40 lg:h-44 lg:w-44" />
          </>
        )}
      </div>
      {leading && <div className="shrink-0 pl-4 sm:pl-6">{leading}</div>}
      <div className={cn("min-w-0 max-w-xl py-4", leading ? "px-4 sm:px-5" : "px-5 sm:px-8")}>
        {eyebrow && <p className="mb-1 text-[12.5px] font-semibold text-white/85">{eyebrow}</p>}
        <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-white/85">{subtitle}</p>}
      </div>
    </section>
  )
}
