// Achats : ce qu'il manque avant de pouvoir créer un achat (fournisseur actif, dépôt actif), avec de quoi le créer
// sur place. Les garde-fous restent ceux du service : ici on donne seulement le moyen de les satisfaire.
import { createSupplierAction, createWarehouseAction } from "@/lib/actions/stock.actions"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

interface Props { missingSupplier: boolean; missingWarehouse: boolean; returnTo: "/achats" | "/achats/import"; purpose: string }

export function PurchasePrerequisites({ missingSupplier, missingWarehouse, returnTo, purpose }: Props) {
  if (!missingSupplier && !missingWarehouse) return null
  const missing = [missingSupplier ? "un fournisseur" : "", missingWarehouse ? "un dépôt" : ""].filter(Boolean).join(" et ")
  return (
    <div className="space-y-3">
      <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">Avant de {purpose}, il manque {missing}. Créez-le{missingSupplier && missingWarehouse ? "s" : ""} ci-dessous : le formulaire s&apos;affichera ensuite.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {missingSupplier && (
          <form action={createSupplierAction} className="space-y-2 rounded-md border border-slate-200 p-3">
            <p className="text-sm font-medium text-slate-700">Nouveau fournisseur</p>
            <Input name="name" required maxLength={200} placeholder="Nom du fournisseur" aria-label="Nom du fournisseur" />
            <Button type="submit">Créer le fournisseur</Button>
          </form>
        )}
        {missingWarehouse && (
          <form action={createWarehouseAction} className="space-y-2 rounded-md border border-slate-200 p-3">
            <input type="hidden" name="retour" value={returnTo} />
            <p className="text-sm font-medium text-slate-700">Nouveau dépôt (lieu où la marchandise est reçue)</p>
            <Input name="name" required maxLength={120} placeholder="Nom du dépôt" aria-label="Nom du dépôt" />
            <Input name="address" maxLength={500} placeholder="Adresse (facultatif)" aria-label="Adresse du dépôt" />
            <Button type="submit">Créer le dépôt</Button>
          </form>
        )}
      </div>
    </div>
  )
}
