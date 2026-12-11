"use client";
import { isExplicitSubmit, preventImplicitEnter } from "@/components/vehicules/explicit-submit"
import { VehicleMileagePanel } from "./VehicleMileagePanel";
import { VehicleWorkspaceNav } from "@/components/vehicules/v3/VehicleWorkspaceNav"
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { companyCivilTimeToIso, selectApprovedTourImport } from "@/lib/vehicules/v3/tour-time";
type Stop = DraftStop & {
    id: string;
    position: number;
    label: string;
    address: string;
    completedAt: string | null;
    skippedAt: string | null;
    skippedReason: string | null;
};
type Tour = {
    id: string;
    title: string;
    status: string;
    revision: number;
    startsAt: string;
    endsAt: string;
    estimatedKm: number | null;
    actualKm: number | null;
    estimatedKmSource: "AUTO" | "MANUAL" | null;
    estimatedKmComputedAt: string | null;
    estimatedKmDetail: (Partial<KmEstimateView> & { errorCode?: string }) | null;
    kmComparison: { estimatedKm: number; actualKm: number; gapKm: number; gapRatio: number | null; alert: boolean } | null;
    fuel: { litres: number; fills: number; unknownLitres: number; lPer100KmIndicative: number | null } | null;
    stops: Stop[];
};
type KmEstimateView = { totalKm: number; tanks: number; approximate: boolean; workDays: number; workDaysSource: "PLANNING" | "CALENDAR"; depotLabel: string; mapsUrl: string; skippedStops: string[]; lodging: { address: string; startDate: string; endDate: string; resolved: boolean } | null; lines: { key: string; label: string; km: number; detail: string }[] };
type DraftStop = {
    label: string;
    address: string;
    worksiteId?: string;
    clientId?: string;
    latitude?: number | null;
    longitude?: number | null;
};
type Data = {
    timezone: string;
    worksites: {
        id: string;
        name: string;
        address: string;
        clientId: string;
        latitude: number | null;
        longitude: number | null;
    }[];
    clients: {
        id: string;
        name: string;
        address: string;
    }[];
    matricule: string;
    teamId: string | null;
    chauffeurId: string | null;
    currentMileage: number | null;
    mileageRevision: number;
    canManage: boolean;
    lastTicketMileage: { mileage: number; at: string } | null;
    tours: Tour[];
};
const statuses: Record<string, string> = { PLANNED: "Planifiée", IN_PROGRESS: "En cours", COMPLETED: "Terminée", CANCELLED: "Annulée" };
function civilInput(value:string,timeZone:string){const parts=new Intl.DateTimeFormat("sv-SE",{timeZone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(value));return parts.replace(" ","T")}
function friendlyError(error: unknown) { const code = error instanceof Error ? error.message : ""; const messages: Record<string, string> = { V3_DISABLED: "Les tournées V3 ne sont pas activées.", FORBIDDEN: "Vous ne disposez pas des droits nécessaires.", UNAUTHENTICATED: "Veuillez vous reconnecter.", TOUR_RESOURCE_CONFLICT: "Le camion, l’équipe ou le chauffeur est déjà réservé sur ce créneau.", DAILY_TEAM_PLANNING_CONFLICT: "Cette tournée est incompatible avec le planning journalier de l’équipe.", DAILY_DRIVER_PLANNING_CONFLICT: "Cette tournée est incompatible avec le planning journalier du chauffeur.", TOUR_ASSIGNMENT_CHANGED: "L’affectation du camion a changé. Vérifiez la tournée.", TOUR_REVISION_CONFLICT: "La tournée a changé. Actualisez la page.", MILEAGE_REVISION_CONFLICT: "Le compteur a changé. Actualisez la page.", INVALID_PAYLOAD: "Vérifiez les dates et les adresses de la tournée.", TOUR_STOPS_PENDING: "Indiquez chaque étape effectuée ou non visitée avant de clôturer.", ARRIVAL_BELOW_DEPARTURE: "Le compteur d’arrivée doit être au moins égal à celui du départ.", TRUCK_ARCHIVED: "Ce véhicule est archivé.", TRIP_ALREADY_OPEN: "Un trajet est déjà en cours pour ce véhicule.", INVALID_CIVIL_TIME: "Vérifiez la date et l’heure saisies.", NONEXISTENT_CIVIL_TIME: "Cette heure n’existe pas dans le fuseau de l’entreprise à cause du changement d’heure. Choisissez un autre horaire.", AMBIGUOUS_CIVIL_TIME: "Cette heure se produit deux fois lors du changement d’heure. Choisissez un autre horaire non ambigu.", IMPORT_UNAVAILABLE: "L’import approuvé n’est plus disponible. Revenez aux imports et vérifiez sa validation.", TOUR_KM_MANUAL: "Les kilomètres de cette tournée sont saisis à la main : repassez-la d’abord en calcul automatique.", TOUR_KM_FROZEN: "Tournée terminée ou annulée : ses kilomètres estimés ne sont plus recalculés." }; return messages[code] || "L’opération n’a pas abouti. Actualisez puis réessayez."; }
export function TourPanel({ truckId, importId, importRevision, importRequested = false, prefill = null }: {
    truckId: string;
    importId?: string;
    importRevision?: number;
    importRequested?: boolean;
    /** Pré-remplissage depuis la fiche chantier : chantier comme étape, jours d'affectation. */
    prefill?: { worksiteId: string; start: string; end: string; site?: { id: string; name: string; address: string; clientId: string; latitude: number | null; longitude: number | null } | null; depotAddress?: string | null } | null;
}) {
    const [data, setData] = useState<Data | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false), [show, setShow] = useState(importRequested);
    const [detailsEditing,setDetailsEditing]=useState<Tour|null>(null);
    const [showMileage,setShowMileage] = useState(false);
    const [editing, setEditing] = useState<Tour | null>(null);
    const [kmAuto, setKmAuto] = useState(true);
    const [draftStops, setDraftStops] = useState<DraftStop[]>([]), [freeAddress, setFreeAddress] = useState("");
    const [approvedImport, setApprovedImport] = useState<ReturnType<typeof selectApprovedTourImport> | null>(null), [importError, setImportError] = useState("");
    useEffect(() => { if (!importRequested)
        return; let cancelled = false; setApprovedImport(null); setImportError(""); if (!importId || !Number.isInteger(importRevision) || !importRevision) {
        setImportError("La référence ou la révision de l’import est invalide.");
        return;
    } void (async () => { try {
        const r = await fetch(`/api/trucks/${encodeURIComponent(truckId)}/address-imports`, { cache: "no-store" });
        if (!r.ok)
            throw new Error("IMPORT_UNAVAILABLE");
        const source = selectApprovedTourImport(await r.json(), importId, importRevision);
        if (!cancelled)
            setApprovedImport(source);
    }
    catch {
        if (!cancelled)
            setImportError("Cet import approuvé et sa révision ne sont plus disponibles parmi les 30 derniers imports. Revenez aux imports pour vérifier et valider la source.");
    } })(); return () => { cancelled = true; }; }, [truckId, importId, importRevision, importRequested]);
    const [prefillTitle, setPrefillTitle] = useState<string | undefined>(undefined), [prefillNotice, setPrefillNotice] = useState("");
    const prefillApplied = useRef(false);
    type KmEstimate = KmEstimateView;
    const [kmEstimate, setKmEstimate] = useState<KmEstimate | null>(null), [kmEstimateError, setKmEstimateError] = useState(""), [estimating, setEstimating] = useState(false), [lunchKm, setLunchKm] = useState(10);
    const [tourEstimates, setTourEstimates] = useState<Record<string, KmEstimate>>({}), [tourEstimateErrors, setTourEstimateErrors] = useState<Record<string, string>>({}), [estimatingTour, setEstimatingTour] = useState<string | null>(null);
    const estimateErrorText = (code: string) => ({ DEPOT_UNKNOWN: "Adresse du dépôt inconnue : renseignez l’adresse de l’entreprise dans Paramètres.", WORKSITE_ADDRESS_NOT_FOUND: "Adresses des étapes non reconnues : corrigez-les (fiche chantier ou étape).", PROVIDER_HOURLY_QUOTA: "Trop de calculs cette heure-ci : réessayez dans quelques minutes.", INVALID_PAYLOAD: "Vérifiez les dates (14 jours au plus).", TOUR_NOT_FOUND: "Tournée introuvable : actualisez la page." } as Record<string, string>)[code] ?? "Calcul impossible pour le moment. Saisissez l’estimation à la main.";
    const requestEstimate = async (body: Record<string, unknown>): Promise<KmEstimate> => {
        const r = await fetch(`/api/trucks/${encodeURIComponent(truckId)}/tours/estimate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, lunchKmPerDay: lunchKm }) });
        const j = await r.json();
        if (!r.ok) throw new Error(j.code);
        return j;
    };
    const estimateKm = async (form: HTMLFormElement | null) => {
        if (!prefill) return;
        setEstimating(true); setKmEstimateError("");
        // Jours civils réellement saisis dans le formulaire (l'utilisateur a pu ajuster les dates proposées).
        const start = String(new FormData(form ?? undefined).get("start") ?? "").slice(0, 10) || prefill.start;
        const end = String(new FormData(form ?? undefined).get("end") ?? "").slice(0, 10) || prefill.end;
        try { setKmEstimate(await requestEstimate({ worksiteId: prefill.worksiteId, start, end })); }
        catch (e) { setKmEstimateError(estimateErrorText(e instanceof Error ? e.message : "")); }
        finally { setEstimating(false); }
    };
    const estimateTour = async (tourId: string) => {
        setEstimatingTour(tourId); setTourEstimateErrors(x => ({ ...x, [tourId]: "" }));
        try { const e = await requestEstimate({ tourId }); setTourEstimates(x => ({ ...x, [tourId]: e })); }
        catch (e) { setTourEstimateErrors(x => ({ ...x, [tourId]: estimateErrorText(e instanceof Error ? e.message : "") })); }
        finally { setEstimatingTour(null); }
    };
    const [recalculating, setRecalculating] = useState<string | null>(null);
    const recalculate = async (tourId: string) => {
        setRecalculating(tourId); setError("");
        try {
            const r = await fetch(`/api/trucks/${encodeURIComponent(truckId)}/tours/${encodeURIComponent(tourId)}/auto-km`, { method: "POST" });
            const j = await r.json();
            if (!r.ok) throw new Error(j.code);
            if (j.outcome === "FAILED") setTourEstimateErrors(x => ({ ...x, [tourId]: estimateErrorText(j.errorCode ?? "") }));
            await load();
        }
        catch (e) { setError(friendlyError(e)); }
        finally { setRecalculating(null); }
    };
    const kmSummary = (t: Tour) => {
        const when = t.estimatedKmComputedAt ? new Date(t.estimatedKmComputedAt).toLocaleString("fr-FR", { timeZone: data?.timezone, dateStyle: "short", timeStyle: "short" }) : null;
        if (t.estimatedKmSource === "MANUAL") return `Km estimés : ${t.estimatedKm ?? "—"} km (saisis à la main, jamais recalculés).`;
        if (t.estimatedKmSource === "AUTO") {
            if (t.estimatedKmDetail?.errorCode && t.estimatedKm === null) return `Km estimés : calcul impossible pour l’instant — ${estimateErrorText(t.estimatedKmDetail.errorCode)}`;
            if (t.estimatedKm === null) return "Km estimés : calcul automatique en cours (actualisez dans un instant).";
            return `Km estimés : ${t.estimatedKm} km (calcul automatique${t.estimatedKmDetail?.approximate ? ", approximatif : nouvel essai cette nuit" : ""}${when ? `, vérifié le ${when}` : ""}${t.status === "COMPLETED" || t.status === "CANCELLED" ? ", figé" : ""}).`;
        }
        return `Km estimés : ${t.estimatedKm === null ? "non renseignés" : `${t.estimatedKm} km`}.`;
    };
    const comparisonView = (t: Tour) => {
        const c = t.kmComparison;
        if (!c) return null;
        const pct = c.gapRatio === null ? "" : ` (${c.gapRatio > 0 ? "+" : ""}${Math.round(c.gapRatio * 100)} %)`;
        return <p role={c.alert ? "alert" : "status"} className={c.alert ? "rounded border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900" : "text-sm text-emerald-800"}>{c.alert ? "Écart à vérifier : " : "Conforme à l’estimation : "}{c.actualKm} km réels pour {c.estimatedKm} km estimés, soit {c.gapKm > 0 ? "+" : ""}{c.gapKm} km{pct}.{c.alert ? " Vérifiez le compteur, un détour ou une étape oubliée." : ""}</p>;
    };
    const fuelView = (t: Tour) => {
        const f = t.fuel;
        if (!f || f.fills === 0) return t.fuel ? <p className="text-sm text-slate-600">Aucun plein enregistré pendant la tournée.</p> : null;
        return <p className="text-sm text-slate-700">Carburant acheté pendant la tournée : {f.litres.toLocaleString("fr-FR")} L en {f.fills} plein{f.fills > 1 ? "s" : ""}{f.unknownLitres > 0 ? ` (${f.unknownLitres} sans litres : ticket manquant)` : ""}{f.lPer100KmIndicative !== null ? `, soit ≈ ${f.lPer100KmIndicative.toLocaleString("fr-FR")} L/100 km (indicatif : dépend du niveau du réservoir au départ et à l’arrivée)` : ""}.</p>;
    };
    const estimateView = (e: KmEstimate) => <div role="status" className="space-y-1 text-sm"><p className="font-semibold">Estimation : {e.totalKm} km (≈ {e.tanks} plein{e.tanks > 1 ? "s" : ""} de 500 km){e.approximate ? " — approximative" : ""}</p><ul className="list-inside list-disc">{e.lines.map((l, i) => <li key={i}>{l.label} : {l.km} km — {l.detail}</li>)}</ul><p className="text-xs text-slate-600">Départ et retour : {e.depotLabel}. {e.workDays} jour{e.workDays > 1 ? "s" : ""} de chantier ({e.workDaysSource === "PLANNING" ? "planning de l’équipe" : "jours du calendrier, aucune affectation trouvée"}). {e.lodging ? `Logement : ${e.lodging.address} (${e.lodging.startDate} → ${e.lodging.endDate})${e.lodging.resolved ? "" : " — adresse non reconnue, trajets logement non comptés"}.` : "Aucun logement trouvé pour l’équipe sur ces dates : trajets logement ↔ chantier non comptés."}{e.skippedStops.length > 0 ? ` Étapes non reconnues, exclues du calcul : ${e.skippedStops.join(", ")}.` : ""}</p><a href={e.mapsUrl} target="_blank" rel="noopener noreferrer" className="inline-block font-medium text-pf-primary-ink underline">Ouvrir l’itinéraire dans Google Maps</a></div>;
    useEffect(() => {
        if (!prefill || !data || prefillApplied.current || !data.canManage)
            return;
        prefillApplied.current = true;
        const site = prefill.site ?? data.worksites.find(w => w.id === prefill.worksiteId);
        if (!site) {
            setPrefillNotice("Le chantier n’a pas d’adresse exploitable : ajoutez l’étape manuellement.");
            setShow(true);
            return;
        }
        setPrefillTitle(site.name);
        const depot = prefill.depotAddress;
        const siteStop = { label: site.name, address: site.address, worksiteId: site.id, clientId: site.clientId, latitude: site.latitude, longitude: site.longitude };
        // Aller-retour depuis le dépôt de l'entreprise quand son adresse est connue (Paramètres → Informations de l'entreprise).
        setDraftStops(depot ? [{ label: "Départ dépôt", address: depot }, siteStop, { label: "Retour dépôt", address: depot }] : [siteStop]);
        setPrefillNotice(depot
            ? "Tournée préparée depuis le chantier (aller-retour depuis le dépôt) : vérifiez les horaires, les adresses et l’ordre des étapes. Une tournée dure 14 jours au plus."
            : "Tournée préparée depuis le chantier : vérifiez les horaires, l’adresse et l’ordre des étapes. Renseignez l’adresse de l’entreprise dans Paramètres pour ajouter automatiquement le départ et le retour au dépôt. Une tournée dure 14 jours au plus.");
        setShow(true);
    }, [prefill, data]);
    const pendingKeys = useRef(new Map<string, string>());
    const url = `/api/trucks/${encodeURIComponent(truckId)}/tours`;
    const load = useCallback(async () => {
        try {
            const r = await fetch(url, { cache: "no-store" });
            const j = await r.json();
            if (!r.ok)
                throw new Error(j.code);
            setData(j);
        }
        catch (e) {
            setError(friendlyError(e));
        }
    }, [url]);
    useEffect(() => { void load(); }, [load]);
    async function send(body: unknown, id?: string) {
        setBusy(true);
        setError("");
        try {
            const signature = JSON.stringify([id, body]);
            let key = pendingKeys.current.get(signature);
            if (!key) {
                key = crypto.randomUUID();
                pendingKeys.current.set(signature, key);
            }
            const r = await fetch(url + (id ? `/${encodeURIComponent(id)}` : ""), { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body: JSON.stringify(body) });
            const j = await r.json();
            if (!r.ok) {
                if (r.status < 500)
                    pendingKeys.current.delete(signature);
                throw new Error(j.code);
            }
            pendingKeys.current.delete(signature);
            await load();
            setShow(false);
            setEditing(null);
            setDetailsEditing(null);
            return true;
        }
        catch (e) {
            setError(friendlyError(e));
            return false;
        }
        finally {
            setBusy(false);
        }
    }
    async function create(form: FormData):Promise<boolean> {
        if (!data)
            return false;
        try {
            if (!editing && importRequested && (!approvedImport || importError))
                throw new Error("IMPORT_UNAVAILABLE");
            const created = editing ? await send({ type: "EDIT", expectedRevision: editing.revision, title: form.get("title"), startsAt: companyCivilTimeToIso(String(form.get("start")), data.timezone), endsAt: companyCivilTimeToIso(String(form.get("end")), data.timezone), estimatedKm: !kmAuto && form.get("km") ? Number(form.get("km")) : null, estimatedKmAuto: kmAuto, stops: draftStops.map(s => ({...s,addressValidated:true})), reason: form.get("reason") }, editing.id) : await send({ title: form.get("title"), startsAt: companyCivilTimeToIso(String(form.get("start")), data.timezone), endsAt: companyCivilTimeToIso(String(form.get("end")), data.timezone), teamId: data.teamId, chauffeurId: data.chauffeurId, estimatedKm: !kmAuto && form.get("km") ? Number(form.get("km")) : null, estimatedKmAuto: kmAuto, ...(importRequested ? { approvedImportId: approvedImport!.id, approvedImportRevision: approvedImport!.revision, stops: [] } : { stops: draftStops.map(s => ({ ...s, addressValidated: true })) }) });
            if (created) { setDraftStops([]); setFreeAddress(""); }
            if (created && !editing && importRequested) {
                setApprovedImport(null);
                setImportError("Cet import a été utilisé pour la tournée. Revenez aux imports pour préparer une autre source.");
            }
            return created;
        }
        catch (e) {
            setError(friendlyError(e));
            return false;
        }
    }
    return <main className="mx-auto max-w-4xl space-y-6 p-6"><VehicleWorkspaceNav truckId={truckId} active="tournees" canManage={data?.canManage ?? false} /><h1 className="text-2xl font-bold">Tournées {data?.matricule}</h1>{error && <p role="alert" className="text-red-700">{error}</p>}{!data && !error && <p>Chargement…</p>}{data?.canManage && <button disabled={busy} type="button" onClick={() => {setEditing(null);setKmAuto(true);setDraftStops([]);setFreeAddress("");setShow(!show)}}>Préparer une tournée</button>}{show && data?.canManage && <form onKeyDown={preventImplicitEnter} key={editing?.id ?? "new"} onSubmit={event=>{if(!isExplicitSubmit(event))return;const form=event.currentTarget;void create(new FormData(form)).then(ok=>{if(ok)form.reset()})}} className="grid gap-3 rounded border p-4"><label>Nom<input className="block border" name="title" defaultValue={editing?.title ?? prefillTitle} required maxLength={200}/></label><p>Horaires de l’entreprise : {data?.timezone}.</p><label>Début<input className="block border" name="start" type="datetime-local" defaultValue={editing ? civilInput(editing.startsAt, data!.timezone) : prefill ? `${prefill.start}T07:00` : undefined} required/></label><label>Fin<input className="block border" name="end" type="datetime-local" defaultValue={editing ? civilInput(editing.endsAt, data!.timezone) : prefill ? `${prefill.end}T19:00` : undefined} required/></label>{!editing && prefillNotice && <p role="status" className="text-sm text-pf-primary-ink">{prefillNotice}</p>}<p>Équipe et chauffeur : affectation actuelle du camion. Le départ vérifiera qu’elle est toujours identique.</p>{!editing && importRequested ? <section aria-label="Adresses importées approuvées"><h2>Adresses de l’import approuvé — lecture seule</h2>{importError ? <p role="alert">{importError}</p> : approvedImport ? <ol className="list-inside list-decimal">{approvedImport.candidates.map((s, i) => <li key={i}>{s.label} — {s.address}</li>)}</ol> : <p>Vérification de l’import…</p>}<Link href={`/vehicules/${encodeURIComponent(truckId)}/imports`}>Revenir aux imports</Link></section> : <><label>Ajouter un chantier existant (200 premiers)<select className="block border" value="" onChange={e => {
                    const s = data?.worksites.find(s => s.id === e.target.value);
                    if (s)
                        setDraftStops([...draftStops, { label: s.name, address: s.address, worksiteId: s.id, clientId: s.clientId, latitude: s.latitude, longitude: s.longitude }]);
                }}><option value="">Choisir…</option>{data?.worksites.map(s => <option key={s.id} value={s.id}>{s.name} — {s.address}</option>)}</select></label><label>Ajouter une adresse client (200 premiers)<select className="block border" value="" onChange={e => {
                    const c = data?.clients.find(c => c.id === e.target.value);
                    if (c)
                        setDraftStops([...draftStops, { label: c.name, address: c.address, clientId: c.id }]);
                }}><option value="">Choisir…</option>{data?.clients.map(c => <option key={c.id} value={c.id}>{c.name} — {c.address}</option>)}</select></label><label>Adresse libre<input className="block w-full border" value={freeAddress} onChange={e => setFreeAddress(e.target.value)}/></label><button type="button" disabled={freeAddress.trim().length < 5 || draftStops.length >= 50} onClick={() => { setDraftStops([...draftStops, { label: `Étape ${draftStops.length + 1}`, address: freeAddress.trim() }]); setFreeAddress(""); }}>Ajouter cette adresse</button><ol>{draftStops.map((s, i) => <li key={i}>{i + 1}. <label>Libellé de l’étape<input value={s.label} onChange={e=>setDraftStops(items=>items.map((item,n)=>n===i?{...item,label:e.target.value}:item))}/></label><label>Adresse de l’étape<input value={s.address} minLength={5} required onChange={e=>setDraftStops(items=>items.map((item,n)=>n===i?{...item,address:e.target.value,latitude:null,longitude:null,worksiteId:undefined,clientId:undefined}:item))}/></label> <button type="button" disabled={i === 0} aria-label={`Monter étape ${i + 1}`} onClick={() => { const next = [...draftStops]; [next[i - 1], next[i]] = [next[i], next[i - 1]]; setDraftStops(next); }}>↑</button><button type="button" aria-label={`Retirer étape ${i + 1}`} onClick={() => setDraftStops(draftStops.filter((_, n) => n !== i))}>Retirer</button></li>)}</ol></>}<label><input type="checkbox" required/> J’ai vérifié chaque adresse et l’ordre des étapes.</label>{!editing && prefill && <section aria-label="Calcul des kilomètres" className="space-y-2 rounded border border-pf-primary/15 bg-pf-primary-soft/40 p-3 text-sm"><div className="flex flex-wrap items-end gap-3"><label>Pause de midi (km aller-retour par jour)<input className="block w-24 border" type="number" min={0} max={200} step={1} value={lunchKm} onChange={e => setLunchKm(Math.max(0, Math.min(200, Number(e.target.value) || 0)))}/></label><button type="button" disabled={estimating} onClick={e => void estimateKm(e.currentTarget.form)}>{estimating ? "Calcul…" : "Calculer les kilomètres"}</button></div>{kmEstimateError && <p role="alert" className="text-red-700">{kmEstimateError}</p>}{kmEstimate && estimateView(kmEstimate)}</section>}<fieldset className="space-y-1 rounded border p-3"><legend>Kilomètres estimés</legend><label className="flex items-center gap-2"><input type="checkbox" name="kmAuto" checked={kmAuto} onChange={e => setKmAuto(e.target.checked)}/> Calcul automatique (itinéraire IGN, logement Booking, planning) — recalculé seul si la tournée change</label>{!kmAuto && <label>Km saisis à la main (ne seront plus recalculés)<input key={kmEstimate ? `estimate-${kmEstimate.totalKm}` : "km"} className="block border" name="km" type="number" min="0" max="100000" step="0.1" required defaultValue={kmEstimate ? kmEstimate.totalKm : editing?.estimatedKm ?? undefined}/></label>}</fieldset>{editing && <label>Motif de modification<input name="reason" required minLength={3} maxLength={2000}/></label>}<button data-explicit-submit="true" type="submit" disabled={busy || (!editing && importRequested ? !approvedImport || !!importError : draftStops.length === 0 || draftStops.length > 50)}>Valider les informations</button><button type="button" disabled={busy} onClick={()=>{setShow(false);setEditing(null);setDraftStops([])}}>Annuler les modifications</button></form>}{data?.tours.length === 0 && <p>Aucune tournée.</p>}{data?.tours.map(t => <article key={t.id} className="space-y-3 rounded border p-4"><h2 className="text-lg font-semibold">{t.title} — {statuses[t.status]}</h2><p>{new Date(t.startsAt).toLocaleString("fr-FR", { timeZone: data.timezone })} → {new Date(t.endsAt).toLocaleString("fr-FR", { timeZone: data.timezone })} ({data.timezone})</p><p>Distance réelle (compteur) : {t.actualKm === null ? "non disponible" : `${t.actualKm} km`}.</p><p>{kmSummary(t)}</p>{comparisonView(t)}{fuelView(t)}{data.canManage && <section aria-label="Kilomètres et itinéraire" className="space-y-2 rounded border border-pf-primary/15 bg-pf-primary-soft/40 p-3">{t.estimatedKmSource === "AUTO" ? <>{t.estimatedKmDetail?.lines && t.estimatedKmDetail.totalKm !== undefined && <details><summary className="cursor-pointer">Détail du calcul et itinéraire</summary>{estimateView(t.estimatedKmDetail as KmEstimate)}</details>}{(t.status === "PLANNED" || t.status === "IN_PROGRESS") && <button type="button" disabled={busy || recalculating === t.id} onClick={() => void recalculate(t.id)}>{recalculating === t.id ? "Calcul…" : "Recalculer maintenant"}</button>}</> : <><button type="button" disabled={busy || estimatingTour === t.id} onClick={() => void estimateTour(t.id)}>{estimatingTour === t.id ? "Calcul…" : "Calculer les kilomètres et l’itinéraire"}</button>{tourEstimates[t.id] && <>{estimateView(tourEstimates[t.id])}{(t.status === "PLANNED" || t.status === "IN_PROGRESS") && <button type="button" disabled={busy} onClick={() => void send({ type: "DETAILS", expectedRevision: t.revision, title: t.title, estimatedKm: null, estimatedKmAuto: true, reason: "Retour au calcul automatique des kilomètres" }, t.id).then(() => setTourEstimates(x => { const n = { ...x }; delete n[t.id]; return n; }))}>Passer en calcul automatique ({tourEstimates[t.id].totalKm} km, recalculé seul ensuite)</button>}</>}</>}{tourEstimateErrors[t.id] && <p role="alert" className="text-red-700">{tourEstimateErrors[t.id]}</p>}</section>}<ol className="list-inside list-decimal">{t.stops.map(s => <li key={s.id}>{s.label} : {s.address} {s.completedAt ? "✓ Effectuée" : s.skippedAt ? `Non visitée : ${s.skippedReason}` : t.status === "IN_PROGRESS" && t.stops.find(x => !x.completedAt && !x.skippedAt)?.id === s.id ? <><button disabled={busy} onClick={() => send({ type: "STOP", expectedRevision: t.revision, stopId: s.id }, t.id)}>Marquer effectuée</button><form onKeyDown={preventImplicitEnter} className="mt-2" onSubmit={event => { if(!isExplicitSubmit(event))return; const form = new FormData(event.currentTarget); void send({ type: "SKIP", expectedRevision: t.revision, stopId: s.id, reason: String(form.get("reason") || "").trim() }, t.id); }}><label>Motif de non-visite<input name="reason" required minLength={1} maxLength={2000} className="mx-2 border" /></label><button data-explicit-submit="true" type="submit" disabled={busy}>Signaler non visitée</button></form></> : null}</li>)}</ol>{(t.status === "PLANNED" || t.status === "IN_PROGRESS") && <form onKeyDown={preventImplicitEnter} onSubmit={event=>{if(!isExplicitSubmit(event))return;const form=new FormData(event.currentTarget);void send({ type: t.status === "PLANNED" ? "START" : "COMPLETE", expectedRevision: t.revision, expectedMileageRevision: data.mileageRevision, mileage: Number(form.get("mileage")) },t.id)}}><label>Compteur {t.status === "PLANNED" ? "au départ" : "à l’arrivée"}<input className="mx-2 border" type="number" name="mileage" min="0" max="9999999" required defaultValue={data.currentMileage ?? undefined}/></label><button data-explicit-submit="true" type="submit" disabled={busy || t.status === "IN_PROGRESS" && t.stops.some(s => !s.completedAt && !s.skippedAt)}>{t.status === "PLANNED" ? "Démarrer" : "Clôturer"}</button>{data.lastTicketMileage && data.lastTicketMileage.mileage > (data.currentMileage ?? 0) && <p className="text-xs text-slate-600">Dernier compteur lu sur un ticket carburant : {data.lastTicketMileage.mileage.toLocaleString("fr-FR")} km le {new Date(data.lastTicketMileage.at).toLocaleDateString("fr-FR", { timeZone: data.timezone })} (simple repère, à vérifier sur le tableau de bord).</p>}</form>}{t.status === "PLANNED" && data.canManage && <button type="button" disabled={busy} onClick={()=>{setEditing(t);setKmAuto(t.estimatedKmSource!=="MANUAL");setDraftStops(t.stops.map(s=>({label:s.label,address:s.address,worksiteId:s.worksiteId,clientId:s.clientId,latitude:s.latitude,longitude:s.longitude})));setShow(true)}}>Modifier</button>}{t.status !== "PLANNED" && data.canManage && <><button type="button" disabled={busy} onClick={()=>setDetailsEditing(t)}>Modifier les informations</button><button type="button" disabled={busy} onClick={()=>setShowMileage(true)}>Modifier les relevés kilométriques</button></>}{detailsEditing?.id===t.id&&data.canManage&&<form key={`details-${t.id}-${t.revision}`} onKeyDown={preventImplicitEnter} className="grid gap-3 rounded border p-4" onSubmit={event=>{if(!isExplicitSubmit(event))return;const form=new FormData(event.currentTarget);void send({type:"DETAILS",expectedRevision:detailsEditing.revision,title:form.get("title"),estimatedKm:form.get("km")?Number(form.get("km")):null,estimatedKmAuto:!form.get("km"),reason:form.get("reason")},t.id)}}><h3>Modifier les informations de la tournée</h3><p>Les horaires, étapes et relevés déjà enregistrés sont conservés.</p><label>Nom<input name="title" required maxLength={200} defaultValue={detailsEditing.title}/></label><label>Km estimés saisis à la main (laisser vide pour le calcul automatique)<input name="km" type="number" min={0} max={100000} step="0.1" defaultValue={detailsEditing.estimatedKmSource==="MANUAL"?detailsEditing.estimatedKm??undefined:undefined}/></label><label>Motif de modification<input name="reason" required minLength={3} maxLength={2000}/></label><button type="submit" data-explicit-submit="true" disabled={busy}>Valider les modifications</button><button type="button" disabled={busy} onClick={()=>setDetailsEditing(null)}>Annuler les modifications</button></form>}{t.status === "PLANNED" && data.canManage && <button disabled={busy} onClick={() => send({ type: "CANCEL", expectedRevision: t.revision }, t.id)}>Annuler la tournée</button>}</article>)}{showMileage&&data?.canManage&&<section className="border rounded p-4"><h2>Modifier les relevés — historique conservé</h2><p>Les étapes effectuées restent tracées. Une correction du relevé recalcule la distance réelle de la tournée.</p><VehicleMileagePanel truckId={truckId} matricule={data.matricule} active={true} canManage={data.canManage} initialMileage={data.currentMileage} onMileageChanged={()=>void load()}/><button type="button" onClick={()=>setShowMileage(false)}>Fermer</button></section>}</main>;
}
