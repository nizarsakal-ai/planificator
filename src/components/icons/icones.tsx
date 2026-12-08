/**
 * Icônes de l'interface (charte graphique) : mêmes noms que l'ancienne bibliothèque au trait fin, dessins Phosphor
 * (licence MIT). Les objets (camion, dossier, calendrier…) sont pleins ; les signes (flèches, croix, coche, loupe…)
 * sont en trait épais, plus lisibles qu'en plein. Chaque dessin est importé par son propre fichier.
 *
 * Mêmes propriétés qu'avant : `className` pour la taille et la couleur, `size` (24 px par défaut). `strokeWidth` est
 * accepté et ignoré (sans objet pour un dessin plein). Les entrées du menu (`nav-config`) gardent leur définition
 * d'origine ; leur dessin vient de `pictogrammes.tsx`.
 */
import { forwardRef, type ComponentType, type ForwardRefExoticComponent, type RefAttributes, type SVGProps } from "react"

import { Archive as PhArchive } from "@phosphor-icons/react/dist/ssr/Archive"
import { ArrowClockwise as PhArrowClockwise } from "@phosphor-icons/react/dist/ssr/ArrowClockwise"
import { ArrowCounterClockwise as PhArrowCounterClockwise } from "@phosphor-icons/react/dist/ssr/ArrowCounterClockwise"
import { ArrowDown as PhArrowDown } from "@phosphor-icons/react/dist/ssr/ArrowDown"
import { ArrowLeft as PhArrowLeft } from "@phosphor-icons/react/dist/ssr/ArrowLeft"
import { ArrowRight as PhArrowRight } from "@phosphor-icons/react/dist/ssr/ArrowRight"
import { ArrowUUpLeft as PhArrowUUpLeft } from "@phosphor-icons/react/dist/ssr/ArrowUUpLeft"
import { ArrowUp as PhArrowUp } from "@phosphor-icons/react/dist/ssr/ArrowUp"
import { ArrowsClockwise as PhArrowsClockwise } from "@phosphor-icons/react/dist/ssr/ArrowsClockwise"
import { ArrowsDownUp as PhArrowsDownUp } from "@phosphor-icons/react/dist/ssr/ArrowsDownUp"
import { ArrowsLeftRight as PhArrowsLeftRight } from "@phosphor-icons/react/dist/ssr/ArrowsLeftRight"
import { ArrowsOutCardinal as PhArrowsOutCardinal } from "@phosphor-icons/react/dist/ssr/ArrowsOutCardinal"
import { Bed as PhBed } from "@phosphor-icons/react/dist/ssr/Bed"
import { Bell as PhBell } from "@phosphor-icons/react/dist/ssr/Bell"
import { Binoculars as PhBinoculars } from "@phosphor-icons/react/dist/ssr/Binoculars"
import { Books as PhBooks } from "@phosphor-icons/react/dist/ssr/Books"
import { Briefcase as PhBriefcase } from "@phosphor-icons/react/dist/ssr/Briefcase"
import { Buildings as PhBuildings } from "@phosphor-icons/react/dist/ssr/Buildings"
import { Calculator as PhCalculator } from "@phosphor-icons/react/dist/ssr/Calculator"
import { CalendarBlank as PhCalendarBlank } from "@phosphor-icons/react/dist/ssr/CalendarBlank"
import { CalendarCheck as PhCalendarCheck } from "@phosphor-icons/react/dist/ssr/CalendarCheck"
import { CalendarDots as PhCalendarDots } from "@phosphor-icons/react/dist/ssr/CalendarDots"
import { CalendarX as PhCalendarX } from "@phosphor-icons/react/dist/ssr/CalendarX"
import { Camera as PhCamera } from "@phosphor-icons/react/dist/ssr/Camera"
import { CaretDown as PhCaretDown } from "@phosphor-icons/react/dist/ssr/CaretDown"
import { CaretLeft as PhCaretLeft } from "@phosphor-icons/react/dist/ssr/CaretLeft"
import { CaretRight as PhCaretRight } from "@phosphor-icons/react/dist/ssr/CaretRight"
import { Certificate as PhCertificate } from "@phosphor-icons/react/dist/ssr/Certificate"
import { ChartBar as PhChartBar } from "@phosphor-icons/react/dist/ssr/ChartBar"
import { ChartBarHorizontal as PhChartBarHorizontal } from "@phosphor-icons/react/dist/ssr/ChartBarHorizontal"
import { ChatCircleText as PhChatCircleText } from "@phosphor-icons/react/dist/ssr/ChatCircleText"
import { Check as PhCheck } from "@phosphor-icons/react/dist/ssr/Check"
import { CheckCircle as PhCheckCircle } from "@phosphor-icons/react/dist/ssr/CheckCircle"
import { Checks as PhChecks } from "@phosphor-icons/react/dist/ssr/Checks"
import { Circle as PhCircle } from "@phosphor-icons/react/dist/ssr/Circle"
import { CircleNotch as PhCircleNotch } from "@phosphor-icons/react/dist/ssr/CircleNotch"
import { ClipboardText as PhClipboardText } from "@phosphor-icons/react/dist/ssr/ClipboardText"
import { Clock as PhClock } from "@phosphor-icons/react/dist/ssr/Clock"
import { ClockCounterClockwise as PhClockCounterClockwise } from "@phosphor-icons/react/dist/ssr/ClockCounterClockwise"
import { Copy as PhCopy } from "@phosphor-icons/react/dist/ssr/Copy"
import { Crown as PhCrown } from "@phosphor-icons/react/dist/ssr/Crown"
import { DotsThree as PhDotsThree } from "@phosphor-icons/react/dist/ssr/DotsThree"
import { DownloadSimple as PhDownloadSimple } from "@phosphor-icons/react/dist/ssr/DownloadSimple"
import { Envelope as PhEnvelope } from "@phosphor-icons/react/dist/ssr/Envelope"
import { Eye as PhEye } from "@phosphor-icons/react/dist/ssr/Eye"
import { EyeSlash as PhEyeSlash } from "@phosphor-icons/react/dist/ssr/EyeSlash"
import { FileArrowDown as PhFileArrowDown } from "@phosphor-icons/react/dist/ssr/FileArrowDown"
import { FileArrowUp as PhFileArrowUp } from "@phosphor-icons/react/dist/ssr/FileArrowUp"
import { FileImage as PhFileImage } from "@phosphor-icons/react/dist/ssr/FileImage"
import { FileMagnifyingGlass as PhFileMagnifyingGlass } from "@phosphor-icons/react/dist/ssr/FileMagnifyingGlass"
import { FilePlus as PhFilePlus } from "@phosphor-icons/react/dist/ssr/FilePlus"
import { FileText as PhFileText } from "@phosphor-icons/react/dist/ssr/FileText"
import { Files as PhFiles } from "@phosphor-icons/react/dist/ssr/Files"
import { FloppyDisk as PhFloppyDisk } from "@phosphor-icons/react/dist/ssr/FloppyDisk"
import { FlowArrow as PhFlowArrow } from "@phosphor-icons/react/dist/ssr/FlowArrow"
import { Folder as PhFolder } from "@phosphor-icons/react/dist/ssr/Folder"
import { FolderLock as PhFolderLock } from "@phosphor-icons/react/dist/ssr/FolderLock"
import { FolderOpen as PhFolderOpen } from "@phosphor-icons/react/dist/ssr/FolderOpen"
import { Funnel as PhFunnel } from "@phosphor-icons/react/dist/ssr/Funnel"
import { GasPump as PhGasPump } from "@phosphor-icons/react/dist/ssr/GasPump"
import { Gauge as PhGauge } from "@phosphor-icons/react/dist/ssr/Gauge"
import { GearSix as PhGearSix } from "@phosphor-icons/react/dist/ssr/GearSix"
import { Handshake as PhHandshake } from "@phosphor-icons/react/dist/ssr/Handshake"
import { HardDrive as PhHardDrive } from "@phosphor-icons/react/dist/ssr/HardDrive"
import { HardHat as PhHardHat } from "@phosphor-icons/react/dist/ssr/HardHat"
import { Highlighter as PhHighlighter } from "@phosphor-icons/react/dist/ssr/Highlighter"
import { Image as PhImage } from "@phosphor-icons/react/dist/ssr/Image"
import { Key as PhKey } from "@phosphor-icons/react/dist/ssr/Key"
import { Lightbulb as PhLightbulb } from "@phosphor-icons/react/dist/ssr/Lightbulb"
import { Lightning as PhLightning } from "@phosphor-icons/react/dist/ssr/Lightning"
import { LinkBreak as PhLinkBreak } from "@phosphor-icons/react/dist/ssr/LinkBreak"
import { List as PhList } from "@phosphor-icons/react/dist/ssr/List"
import { ListChecks as PhListChecks } from "@phosphor-icons/react/dist/ssr/ListChecks"
import { Lock as PhLock } from "@phosphor-icons/react/dist/ssr/Lock"
import { LockKey as PhLockKey } from "@phosphor-icons/react/dist/ssr/LockKey"
import { MagnifyingGlass as PhMagnifyingGlass } from "@phosphor-icons/react/dist/ssr/MagnifyingGlass"
import { MagnifyingGlassMinus as PhMagnifyingGlassMinus } from "@phosphor-icons/react/dist/ssr/MagnifyingGlassMinus"
import { MagnifyingGlassPlus as PhMagnifyingGlassPlus } from "@phosphor-icons/react/dist/ssr/MagnifyingGlassPlus"
import { MapPin as PhMapPin } from "@phosphor-icons/react/dist/ssr/MapPin"
import { MapTrifold as PhMapTrifold } from "@phosphor-icons/react/dist/ssr/MapTrifold"
import { Megaphone as PhMegaphone } from "@phosphor-icons/react/dist/ssr/Megaphone"
import { Microphone as PhMicrophone } from "@phosphor-icons/react/dist/ssr/Microphone"
import { MicrophoneSlash as PhMicrophoneSlash } from "@phosphor-icons/react/dist/ssr/MicrophoneSlash"
import { Minus as PhMinus } from "@phosphor-icons/react/dist/ssr/Minus"
import { NavigationArrow as PhNavigationArrow } from "@phosphor-icons/react/dist/ssr/NavigationArrow"
import { Note as PhNote } from "@phosphor-icons/react/dist/ssr/Note"
import { Package as PhPackage } from "@phosphor-icons/react/dist/ssr/Package"
import { Palette as PhPalette } from "@phosphor-icons/react/dist/ssr/Palette"
import { PaperPlaneTilt as PhPaperPlaneTilt } from "@phosphor-icons/react/dist/ssr/PaperPlaneTilt"
import { Paperclip as PhPaperclip } from "@phosphor-icons/react/dist/ssr/Paperclip"
import { Path as PhPath } from "@phosphor-icons/react/dist/ssr/Path"
import { PenNib as PhPenNib } from "@phosphor-icons/react/dist/ssr/PenNib"
import { PencilLine as PhPencilLine } from "@phosphor-icons/react/dist/ssr/PencilLine"
import { PencilSimple as PhPencilSimple } from "@phosphor-icons/react/dist/ssr/PencilSimple"
import { Phone as PhPhone } from "@phosphor-icons/react/dist/ssr/Phone"
import { PiggyBank as PhPiggyBank } from "@phosphor-icons/react/dist/ssr/PiggyBank"
import { Plugs as PhPlugs } from "@phosphor-icons/react/dist/ssr/Plugs"
import { Plus as PhPlus } from "@phosphor-icons/react/dist/ssr/Plus"
import { Power as PhPower } from "@phosphor-icons/react/dist/ssr/Power"
import { Printer as PhPrinter } from "@phosphor-icons/react/dist/ssr/Printer"
import { Receipt as PhReceipt } from "@phosphor-icons/react/dist/ssr/Receipt"
import { Rows as PhRows } from "@phosphor-icons/react/dist/ssr/Rows"
import { Scan as PhScan } from "@phosphor-icons/react/dist/ssr/Scan"
import { Scissors as PhScissors } from "@phosphor-icons/react/dist/ssr/Scissors"
import { ShareNetwork as PhShareNetwork } from "@phosphor-icons/react/dist/ssr/ShareNetwork"
import { ShieldCheck as PhShieldCheck } from "@phosphor-icons/react/dist/ssr/ShieldCheck"
import { ShoppingCart as PhShoppingCart } from "@phosphor-icons/react/dist/ssr/ShoppingCart"
import { SignIn as PhSignIn } from "@phosphor-icons/react/dist/ssr/SignIn"
import { SignOut as PhSignOut } from "@phosphor-icons/react/dist/ssr/SignOut"
import { Signature as PhSignature } from "@phosphor-icons/react/dist/ssr/Signature"
import { SlidersHorizontal as PhSlidersHorizontal } from "@phosphor-icons/react/dist/ssr/SlidersHorizontal"
import { SpeakerHigh as PhSpeakerHigh } from "@phosphor-icons/react/dist/ssr/SpeakerHigh"
import { SpeakerX as PhSpeakerX } from "@phosphor-icons/react/dist/ssr/SpeakerX"
import { Square as PhSquare } from "@phosphor-icons/react/dist/ssr/Square"
import { SquaresFour as PhSquaresFour } from "@phosphor-icons/react/dist/ssr/SquaresFour"
import { Stack as PhStack } from "@phosphor-icons/react/dist/ssr/Stack"
import { Storefront as PhStorefront } from "@phosphor-icons/react/dist/ssr/Storefront"
import { Sun as PhSun } from "@phosphor-icons/react/dist/ssr/Sun"
import { Target as PhTarget } from "@phosphor-icons/react/dist/ssr/Target"
import { TextT as PhTextT } from "@phosphor-icons/react/dist/ssr/TextT"
import { Trash as PhTrash } from "@phosphor-icons/react/dist/ssr/Trash"
import { Tray as PhTray } from "@phosphor-icons/react/dist/ssr/Tray"
import { TreePalm as PhTreePalm } from "@phosphor-icons/react/dist/ssr/TreePalm"
import { TrendUp as PhTrendUp } from "@phosphor-icons/react/dist/ssr/TrendUp"
import { Truck as PhTruck } from "@phosphor-icons/react/dist/ssr/Truck"
import { UploadSimple as PhUploadSimple } from "@phosphor-icons/react/dist/ssr/UploadSimple"
import { User as PhUser } from "@phosphor-icons/react/dist/ssr/User"
import { UserCheck as PhUserCheck } from "@phosphor-icons/react/dist/ssr/UserCheck"
import { UserMinus as PhUserMinus } from "@phosphor-icons/react/dist/ssr/UserMinus"
import { UserPlus as PhUserPlus } from "@phosphor-icons/react/dist/ssr/UserPlus"
import { Users as PhUsers } from "@phosphor-icons/react/dist/ssr/Users"
import { UsersThree as PhUsersThree } from "@phosphor-icons/react/dist/ssr/UsersThree"
import { Wallet as PhWallet } from "@phosphor-icons/react/dist/ssr/Wallet"
import { Warning as PhWarning } from "@phosphor-icons/react/dist/ssr/Warning"
import { WarningCircle as PhWarningCircle } from "@phosphor-icons/react/dist/ssr/WarningCircle"
import { WifiHigh as PhWifiHigh } from "@phosphor-icons/react/dist/ssr/WifiHigh"
import { WifiSlash as PhWifiSlash } from "@phosphor-icons/react/dist/ssr/WifiSlash"
import { Wrench as PhWrench } from "@phosphor-icons/react/dist/ssr/Wrench"
import { X as PhX } from "@phosphor-icons/react/dist/ssr/X"
import { XCircle as PhXCircle } from "@phosphor-icons/react/dist/ssr/XCircle"

export type IconeProps = Omit<SVGProps<SVGSVGElement>, "ref"> & { size?: number | string; strokeWidth?: number | string; absoluteStrokeWidth?: boolean }
/** Type d'une icône (nom conservé pour les fichiers qui typent une icône reçue en propriété). */
export type LucideIcon = ForwardRefExoticComponent<IconeProps & RefAttributes<SVGSVGElement>>

type Dessin = ComponentType<Omit<IconeProps, "strokeWidth" | "absoluteStrokeWidth"> & RefAttributes<SVGSVGElement> & { weight?: "fill" | "bold" }>

function icone(Dessin: Dessin, weight: "fill" | "bold", nom: string): LucideIcon {
  const Icone = forwardRef<SVGSVGElement, IconeProps>(({ size = 24, strokeWidth: _trait, absoluteStrokeWidth: _absolu, ...rest }, ref) => (
    <Dessin ref={ref} weight={weight} size={size} {...rest} />
  ))
  Icone.displayName = nom
  return Icone
}

export const AlertCircle = icone(PhWarningCircle, "fill", "AlertCircle")
export const AlertTriangle = icone(PhWarning, "fill", "AlertTriangle")
export const Archive = icone(PhArchive, "fill", "Archive")
export const ArchiveRestore = icone(PhArrowCounterClockwise, "bold", "ArchiveRestore")
export const ArrowDown = icone(PhArrowDown, "bold", "ArrowDown")
export const ArrowLeft = icone(PhArrowLeft, "bold", "ArrowLeft")
export const ArrowLeftRight = icone(PhArrowsLeftRight, "bold", "ArrowLeftRight")
export const ArrowRight = icone(PhArrowRight, "bold", "ArrowRight")
export const ArrowUp = icone(PhArrowUp, "bold", "ArrowUp")
export const ArrowUpDown = icone(PhArrowsDownUp, "bold", "ArrowUpDown")
export const BarChart2 = icone(PhChartBar, "fill", "BarChart2")
export const BarChart3 = icone(PhChartBar, "fill", "BarChart3")
export const BedDouble = icone(PhBed, "fill", "BedDouble")
export const Bell = icone(PhBell, "fill", "Bell")
export const Boxes = icone(PhPackage, "fill", "Boxes")
export const Briefcase = icone(PhBriefcase, "fill", "Briefcase")
export const Building2 = icone(PhBuildings, "fill", "Building2")
export const Calculator = icone(PhCalculator, "fill", "Calculator")
export const Calendar = icone(PhCalendarBlank, "fill", "Calendar")
export const CalendarCheck = icone(PhCalendarCheck, "fill", "CalendarCheck")
export const CalendarClock = icone(PhCalendarDots, "fill", "CalendarClock")
export const CalendarDays = icone(PhCalendarDots, "fill", "CalendarDays")
export const CalendarOff = icone(PhCalendarX, "fill", "CalendarOff")
export const Camera = icone(PhCamera, "fill", "Camera")
export const Check = icone(PhCheck, "bold", "Check")
export const CheckCheck = icone(PhChecks, "bold", "CheckCheck")
export const CheckCircle = icone(PhCheckCircle, "fill", "CheckCircle")
export const CheckCircle2 = icone(PhCheckCircle, "fill", "CheckCircle2")
export const ChevronDown = icone(PhCaretDown, "bold", "ChevronDown")
export const ChevronLeft = icone(PhCaretLeft, "bold", "ChevronLeft")
export const ChevronRight = icone(PhCaretRight, "bold", "ChevronRight")
export const Circle = icone(PhCircle, "bold", "Circle")
export const ClipboardCheck = icone(PhListChecks, "bold", "ClipboardCheck")
export const ClipboardList = icone(PhClipboardText, "fill", "ClipboardList")
export const Clock = icone(PhClock, "fill", "Clock")
export const Clock3 = icone(PhClock, "fill", "Clock3")
export const Combine = icone(PhStack, "fill", "Combine")
export const Copy = icone(PhCopy, "fill", "Copy")
export const Crown = icone(PhCrown, "fill", "Crown")
export const Download = icone(PhDownloadSimple, "bold", "Download")
export const Ellipsis = icone(PhDotsThree, "bold", "Ellipsis")
export const Eye = icone(PhEye, "fill", "Eye")
export const EyeOff = icone(PhEyeSlash, "fill", "EyeOff")
export const FileBadge = icone(PhCertificate, "fill", "FileBadge")
export const FileDown = icone(PhFileArrowDown, "fill", "FileDown")
export const FileImage = icone(PhFileImage, "fill", "FileImage")
export const FileOutput = icone(PhFileArrowUp, "fill", "FileOutput")
export const FilePenLine = icone(PhPencilLine, "fill", "FilePenLine")
export const FilePlus2 = icone(PhFilePlus, "fill", "FilePlus2")
export const FileSearch = icone(PhFileMagnifyingGlass, "fill", "FileSearch")
export const FileText = icone(PhFileText, "fill", "FileText")
export const FileUp = icone(PhFileArrowUp, "fill", "FileUp")
export const Files = icone(PhFiles, "fill", "Files")
export const Filter = icone(PhFunnel, "fill", "Filter")
export const Folder = icone(PhFolder, "fill", "Folder")
export const FolderLock = icone(PhFolderLock, "fill", "FolderLock")
export const FolderOpen = icone(PhFolderOpen, "fill", "FolderOpen")
export const Fuel = icone(PhGasPump, "fill", "Fuel")
export const GanttChart = icone(PhChartBarHorizontal, "fill", "GanttChart")
export const Gauge = icone(PhGauge, "fill", "Gauge")
export const Handshake = icone(PhHandshake, "fill", "Handshake")
export const HardDrive = icone(PhHardDrive, "fill", "HardDrive")
export const HardHat = icone(PhHardHat, "fill", "HardHat")
export const Highlighter = icone(PhHighlighter, "fill", "Highlighter")
export const History = icone(PhClockCounterClockwise, "bold", "History")
export const Image = icone(PhImage, "fill", "Image")
export const KeyRound = icone(PhKey, "fill", "KeyRound")
export const Layers = icone(PhStack, "fill", "Layers")
export const LayoutDashboard = icone(PhSquaresFour, "fill", "LayoutDashboard")
export const LayoutGrid = icone(PhSquaresFour, "fill", "LayoutGrid")
export const LayoutList = icone(PhRows, "fill", "LayoutList")
export const Library = icone(PhBooks, "fill", "Library")
export const Lightbulb = icone(PhLightbulb, "fill", "Lightbulb")
export const Link2Off = icone(PhLinkBreak, "bold", "Link2Off")
export const List = icone(PhList, "bold", "List")
export const Loader2 = icone(PhCircleNotch, "bold", "Loader2")
export const Lock = icone(PhLock, "fill", "Lock")
export const LockKeyhole = icone(PhLockKey, "fill", "LockKeyhole")
export const LogIn = icone(PhSignIn, "bold", "LogIn")
export const LogOut = icone(PhSignOut, "bold", "LogOut")
export const Mail = icone(PhEnvelope, "fill", "Mail")
export const Map = icone(PhMapTrifold, "fill", "Map")
export const MapPin = icone(PhMapPin, "fill", "MapPin")
export const Megaphone = icone(PhMegaphone, "fill", "Megaphone")
export const Menu = icone(PhList, "bold", "Menu")
export const MessageSquareText = icone(PhChatCircleText, "fill", "MessageSquareText")
export const Mic = icone(PhMicrophone, "fill", "Mic")
export const MicOff = icone(PhMicrophoneSlash, "fill", "MicOff")
export const Minus = icone(PhMinus, "bold", "Minus")
export const MoreHorizontal = icone(PhDotsThree, "bold", "MoreHorizontal")
export const Move = icone(PhArrowsOutCardinal, "bold", "Move")
export const Navigation = icone(PhNavigationArrow, "fill", "Navigation")
export const Package = icone(PhPackage, "fill", "Package")
export const PackageCheck = icone(PhTray, "fill", "PackageCheck")
export const Palette = icone(PhPalette, "fill", "Palette")
export const Paperclip = icone(PhPaperclip, "bold", "Paperclip")
export const PenLine = icone(PhPencilLine, "fill", "PenLine")
export const PenTool = icone(PhPenNib, "fill", "PenTool")
export const Pencil = icone(PhPencilSimple, "fill", "Pencil")
export const Phone = icone(PhPhone, "fill", "Phone")
export const PiggyBank = icone(PhPiggyBank, "fill", "PiggyBank")
export const PlugZap = icone(PhPlugs, "fill", "PlugZap")
export const Plus = icone(PhPlus, "bold", "Plus")
export const Power = icone(PhPower, "bold", "Power")
export const PowerOff = icone(PhPower, "bold", "PowerOff")
export const Printer = icone(PhPrinter, "fill", "Printer")
export const Radar = icone(PhBinoculars, "fill", "Radar")
export const Receipt = icone(PhReceipt, "fill", "Receipt")
export const RefreshCw = icone(PhArrowsClockwise, "bold", "RefreshCw")
export const RotateCcw = icone(PhArrowCounterClockwise, "bold", "RotateCcw")
export const RotateCw = icone(PhArrowClockwise, "bold", "RotateCw")
export const Route = icone(PhPath, "bold", "Route")
export const Save = icone(PhFloppyDisk, "fill", "Save")
export const ScanLine = icone(PhScan, "bold", "ScanLine")
export const ScanText = icone(PhScan, "bold", "ScanText")
export const Scissors = icone(PhScissors, "fill", "Scissors")
export const Search = icone(PhMagnifyingGlass, "bold", "Search")
export const SearchX = icone(PhMagnifyingGlassMinus, "bold", "SearchX")
export const Send = icone(PhPaperPlaneTilt, "fill", "Send")
export const Settings = icone(PhGearSix, "fill", "Settings")
export const Share = icone(PhShareNetwork, "fill", "Share")
export const ShieldCheck = icone(PhShieldCheck, "fill", "ShieldCheck")
export const ShoppingCart = icone(PhShoppingCart, "fill", "ShoppingCart")
export const Signature = icone(PhSignature, "bold", "Signature")
export const SlidersHorizontal = icone(PhSlidersHorizontal, "bold", "SlidersHorizontal")
export const Square = icone(PhSquare, "bold", "Square")
export const StickyNote = icone(PhNote, "fill", "StickyNote")
export const Store = icone(PhStorefront, "fill", "Store")
export const Sun = icone(PhSun, "fill", "Sun")
export const Target = icone(PhTarget, "bold", "Target")
export const Trash2 = icone(PhTrash, "fill", "Trash2")
export const TreePalm = icone(PhTreePalm, "fill", "TreePalm")
export const TrendingUp = icone(PhTrendUp, "bold", "TrendingUp")
export const TriangleAlert = icone(PhWarning, "fill", "TriangleAlert")
export const Truck = icone(PhTruck, "fill", "Truck")
export const Type = icone(PhTextT, "bold", "Type")
export const Undo2 = icone(PhArrowUUpLeft, "bold", "Undo2")
export const Upload = icone(PhUploadSimple, "bold", "Upload")
export const User = icone(PhUser, "fill", "User")
export const UserCheck = icone(PhUserCheck, "fill", "UserCheck")
export const UserMinus = icone(PhUserMinus, "fill", "UserMinus")
export const UserPlus = icone(PhUserPlus, "fill", "UserPlus")
export const UserX = icone(PhUserMinus, "fill", "UserX")
export const Users = icone(PhUsers, "fill", "Users")
export const UsersRound = icone(PhUsersThree, "fill", "UsersRound")
export const Volume2 = icone(PhSpeakerHigh, "fill", "Volume2")
export const VolumeX = icone(PhSpeakerX, "fill", "VolumeX")
export const Wallet = icone(PhWallet, "fill", "Wallet")
export const Wifi = icone(PhWifiHigh, "bold", "Wifi")
export const WifiOff = icone(PhWifiSlash, "bold", "WifiOff")
export const Workflow = icone(PhFlowArrow, "bold", "Workflow")
export const Wrench = icone(PhWrench, "fill", "Wrench")
export const X = icone(PhX, "bold", "X")
export const XCircle = icone(PhXCircle, "fill", "XCircle")
export const Zap = icone(PhLightning, "fill", "Zap")
export const ZoomIn = icone(PhMagnifyingGlassPlus, "bold", "ZoomIn")
export const ZoomOut = icone(PhMagnifyingGlassMinus, "bold", "ZoomOut")
