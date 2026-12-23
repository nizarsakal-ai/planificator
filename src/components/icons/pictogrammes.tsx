/**
 * Pictogrammes de l'interface (charte graphique, docs/charte-graphique/05-pictogrammes.html) : dessins pleins de la
 * bibliothèque Phosphor (licence MIT), choisis pour leur lisibilité à petite taille. Chaque pictogramme est importé
 * par son propre fichier, pour ne charger que ceux qui servent.
 *
 * Les entrées du menu gardent leur définition d'origine (`nav-config`) : seul le dessin affiché change, retrouvé ici par
 * l'adresse de l'entrée. Une entrée sans correspondance garde son icône d'origine (jamais d'entrée sans dessin).
 */
import type { ComponentType, ElementType } from "react"

import { ArrowUUpLeft } from "@phosphor-icons/react/dist/ssr/ArrowUUpLeft"
import { Bank } from "@phosphor-icons/react/dist/ssr/Bank"
import { Bed } from "@phosphor-icons/react/dist/ssr/Bed"
import { Binoculars } from "@phosphor-icons/react/dist/ssr/Binoculars"
import { Books } from "@phosphor-icons/react/dist/ssr/Books"
import { Buildings } from "@phosphor-icons/react/dist/ssr/Buildings"
import { Calculator } from "@phosphor-icons/react/dist/ssr/Calculator"
import { CalendarBlank } from "@phosphor-icons/react/dist/ssr/CalendarBlank"
import { CalendarCheck } from "@phosphor-icons/react/dist/ssr/CalendarCheck"
import { CalendarDots } from "@phosphor-icons/react/dist/ssr/CalendarDots"
import { CalendarX } from "@phosphor-icons/react/dist/ssr/CalendarX"
import { Camera } from "@phosphor-icons/react/dist/ssr/Camera"
import { ChartBar } from "@phosphor-icons/react/dist/ssr/ChartBar"
import { ChartBarHorizontal } from "@phosphor-icons/react/dist/ssr/ChartBarHorizontal"
import { ChartLineUp } from "@phosphor-icons/react/dist/ssr/ChartLineUp"
import { ChatCircleText } from "@phosphor-icons/react/dist/ssr/ChatCircleText"
import { ClipboardText } from "@phosphor-icons/react/dist/ssr/ClipboardText"
import { Clock } from "@phosphor-icons/react/dist/ssr/Clock"
import { DotsThree } from "@phosphor-icons/react/dist/ssr/DotsThree"
import { Envelope } from "@phosphor-icons/react/dist/ssr/Envelope"
import { FileText } from "@phosphor-icons/react/dist/ssr/FileText"
import { Files } from "@phosphor-icons/react/dist/ssr/Files"
import { FlowArrow } from "@phosphor-icons/react/dist/ssr/FlowArrow"
import { FolderOpen } from "@phosphor-icons/react/dist/ssr/FolderOpen"
import { FolderUser } from "@phosphor-icons/react/dist/ssr/FolderUser"
import { GasPump } from "@phosphor-icons/react/dist/ssr/GasPump"
import { GearSix } from "@phosphor-icons/react/dist/ssr/GearSix"
import { Handshake } from "@phosphor-icons/react/dist/ssr/Handshake"
import { HardHat } from "@phosphor-icons/react/dist/ssr/HardHat"
import { Invoice } from "@phosphor-icons/react/dist/ssr/Invoice"
import { Lightbulb } from "@phosphor-icons/react/dist/ssr/Lightbulb"
import { ListChecks } from "@phosphor-icons/react/dist/ssr/ListChecks"
import { SealCheck } from "@phosphor-icons/react/dist/ssr/SealCheck"
import { Megaphone } from "@phosphor-icons/react/dist/ssr/Megaphone"
import { Moon } from "@phosphor-icons/react/dist/ssr/Moon"
import { Package } from "@phosphor-icons/react/dist/ssr/Package"
import { PencilLine } from "@phosphor-icons/react/dist/ssr/PencilLine"
import { PiggyBank } from "@phosphor-icons/react/dist/ssr/PiggyBank"
import { Plant } from "@phosphor-icons/react/dist/ssr/Plant"
import { Plugs } from "@phosphor-icons/react/dist/ssr/Plugs"
import { Printer } from "@phosphor-icons/react/dist/ssr/Printer"
import { Receipt } from "@phosphor-icons/react/dist/ssr/Receipt"
import { ShoppingCart } from "@phosphor-icons/react/dist/ssr/ShoppingCart"
import { SquaresFour } from "@phosphor-icons/react/dist/ssr/SquaresFour"
import { Stack } from "@phosphor-icons/react/dist/ssr/Stack"
import { Storefront } from "@phosphor-icons/react/dist/ssr/Storefront"
import { Sun } from "@phosphor-icons/react/dist/ssr/Sun"
import { Target } from "@phosphor-icons/react/dist/ssr/Target"
import { Tray } from "@phosphor-icons/react/dist/ssr/Tray"
import { Truck } from "@phosphor-icons/react/dist/ssr/Truck"
import { User } from "@phosphor-icons/react/dist/ssr/User"
import { Users } from "@phosphor-icons/react/dist/ssr/Users"
import { UsersThree } from "@phosphor-icons/react/dist/ssr/UsersThree"
import { Wrench } from "@phosphor-icons/react/dist/ssr/Wrench"

type Pictogramme = ComponentType<{ className?: string; weight?: "fill"; "aria-hidden"?: boolean | "true" | "false" }>

/** Fige la graisse « pleine » : les appelants ne passent que la taille et la couleur (classes). */
function plein(Icone: Pictogramme, nom: string) {
  const Plein = ({ className }: { className?: string }) => <Icone weight="fill" className={className} aria-hidden="true" />
  Plein.displayName = `Pictogramme(${nom})`
  return Plein
}

const ArrowUUpLeftPlein = plein(ArrowUUpLeft, "ArrowUUpLeft")
const BankPlein = plein(Bank, "Bank")
const BedPlein = plein(Bed, "Bed")
const BinocularsPlein = plein(Binoculars, "Binoculars")
const BooksPlein = plein(Books, "Books")
const BuildingsPlein = plein(Buildings, "Buildings")
const CalculatorPlein = plein(Calculator, "Calculator")
const CalendarBlankPlein = plein(CalendarBlank, "CalendarBlank")
const CalendarCheckPlein = plein(CalendarCheck, "CalendarCheck")
const CalendarDotsPlein = plein(CalendarDots, "CalendarDots")
const CalendarXPlein = plein(CalendarX, "CalendarX")
const CameraPlein = plein(Camera, "Camera")
const ChartBarPlein = plein(ChartBar, "ChartBar")
const ChartBarHorizontalPlein = plein(ChartBarHorizontal, "ChartBarHorizontal")
const ChartLineUpPlein = plein(ChartLineUp, "ChartLineUp")
const ChatCircleTextPlein = plein(ChatCircleText, "ChatCircleText")
const ClipboardTextPlein = plein(ClipboardText, "ClipboardText")
const ClockPlein = plein(Clock, "Clock")
const DotsThreePlein = plein(DotsThree, "DotsThree")
const EnvelopePlein = plein(Envelope, "Envelope")
const FileTextPlein = plein(FileText, "FileText")
const FilesPlein = plein(Files, "Files")
const FlowArrowPlein = plein(FlowArrow, "FlowArrow")
const FolderOpenPlein = plein(FolderOpen, "FolderOpen")
const FolderUserPlein = plein(FolderUser, "FolderUser")
const GasPumpPlein = plein(GasPump, "GasPump")
const GearSixPlein = plein(GearSix, "GearSix")
const HandshakePlein = plein(Handshake, "Handshake")
const HardHatPlein = plein(HardHat, "HardHat")
const InvoicePlein = plein(Invoice, "Invoice")
const LightbulbPlein = plein(Lightbulb, "Lightbulb")
const ListChecksPlein = plein(ListChecks, "ListChecks")
const SealCheckPlein = plein(SealCheck, "SealCheck")
const MegaphonePlein = plein(Megaphone, "Megaphone")
const MoonPlein = plein(Moon, "Moon")
const PackagePlein = plein(Package, "Package")
const PencilLinePlein = plein(PencilLine, "PencilLine")
const PiggyBankPlein = plein(PiggyBank, "PiggyBank")
const PlantPlein = plein(Plant, "Plant")
const PlugsPlein = plein(Plugs, "Plugs")
const PrinterPlein = plein(Printer, "Printer")
const ReceiptPlein = plein(Receipt, "Receipt")
const ShoppingCartPlein = plein(ShoppingCart, "ShoppingCart")
const SquaresFourPlein = plein(SquaresFour, "SquaresFour")
const StackPlein = plein(Stack, "Stack")
const StorefrontPlein = plein(Storefront, "Storefront")
const SunPlein = plein(Sun, "Sun")
const TargetPlein = plein(Target, "Target")
const TrayPlein = plein(Tray, "Tray")
const TruckPlein = plein(Truck, "Truck")
const UserPlein = plein(User, "User")
const UsersPlein = plein(Users, "Users")
const UsersThreePlein = plein(UsersThree, "UsersThree")
const WrenchPlein = plein(Wrench, "Wrench")

/** Dessin de chaque entrée du menu, par adresse. */
const PICTOGRAMMES_PAR_ADRESSE: Readonly<Record<string, ElementType>> = {
  "/dashboard": SquaresFourPlein,
  "/rapports": ChartBarPlein,
  "/assistant": LightbulbPlein,
  "/chantiers": HardHatPlein,
  "/photos-engins": CameraPlein,
  "/vehicules": TruckPlein,
  "/stock": PackagePlein,
  "/achats": ShoppingCartPlein,
  "/materiel": WrenchPlein,
  "/logements": BedPlein,
  "/reserves": ListChecksPlein,
  "/taches": ListChecksPlein,
  "/messagerie": ChatCircleTextPlein,
  "/mission-du-mois": ClipboardTextPlein,
  "/file-de-controle": SealCheckPlein,
  "/bons-de-commande": ClipboardTextPlein,
  "/bons-de-livraison": TrayPlein,
  "/ticket-carburant": GasPumpPlein,
  "/planning": CalendarBlankPlein,
  "/planning/moi": CalendarBlankPlein,
  "/planning/calendrier": CalendarDotsPlein,
  "/planning/gantt": ChartBarHorizontalPlein,
  "/planning/personnel": UsersPlein,
  "/planning-horaire": ClockPlein,
  "/planning/equipe": ClipboardTextPlein,
  "/mes-documents": FolderOpenPlein,
  "/rh/documents": FolderUserPlein,
  "/employes": UsersThreePlein,
  "/equipes": StackPlein,
  "/absences": CalendarXPlein,
  "/mes-absences": CalendarXPlein,
  "/pointages": ClockPlein,
  "/pointage": ClockPlein,
  "/notes-de-frais": ReceiptPlein,
  "/mes-notes-de-frais": ReceiptPlein,
  "/pre-paie": CalendarCheckPlein,
  "/clients": BuildingsPlein,
  "/consultations": EnvelopePlein,
  "/opportunites": BinocularsPlein,
  "/articles": BooksPlein,
  "/tableaux-de-bord": ChartLineUpPlein,
  "/crm/opportunites": TargetPlein,
  "/marketing": MegaphonePlein,
  "/boutique": StorefrontPlein,
  "/devis": FileTextPlein,
  "/factures": InvoicePlein,
  "/factures/avoirs": ArrowUUpLeftPlein,
  "/comptabilite": CalculatorPlein,
  "/comptabilite/fournisseurs": ReceiptPlein,
  "/factures-fournisseurs": ReceiptPlein,
  "/depot-factures-clients": FilesPlein,
  "/budgets": PiggyBankPlein,
  "/super-admin/entreprises": BankPlein,
  "/parametres": GearSixPlein,
  "/automatisations": FlowArrowPlein,
  "/connecteurs": PlugsPlein,
  "/studio-documents": PencilLinePlein,
  "/imprimerie": PrinterPlein,
  "/profil": UserPlein,
}

/** Dessin de chaque catégorie du menu. */
const PICTOGRAMMES_PAR_CATEGORIE: Readonly<Record<string, ElementType>> = {
  pilotage: SquaresFourPlein,
  terrain: HardHatPlein,
  planning: CalendarBlankPlein,
  rh: UsersThreePlein,
  commercial: HandshakePlein,
  finance: CalculatorPlein,
  administration: GearSixPlein,
  autres: DotsThreePlein,
}

/** Pictogramme plein d'une entrée du menu ; à défaut, son icône d'origine. */
export function pictogrammeEntree(item: { href: string; icon: ElementType }): ElementType {
  return PICTOGRAMMES_PAR_ADRESSE[item.href] ?? item.icon
}

/** Pictogramme plein d'une catégorie du menu ; à défaut, son icône d'origine. */
export function pictogrammeCategorie(category: { id: string; icon: ElementType }): ElementType {
  return PICTOGRAMMES_PAR_CATEGORIE[category.id] ?? category.icon
}

/** Adresses couvertes (contrôle par les tests). */
export const ADRESSES_AVEC_PICTOGRAMME: readonly string[] = Object.keys(PICTOGRAMMES_PAR_ADRESSE)

export const PictoDiscussion = ChatCircleTextPlein
export const PictoClair = SunPlein
export const PictoNuit = MoonPlein
export const PictoTerre = PlantPlein
