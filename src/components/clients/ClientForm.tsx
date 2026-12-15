"use client"

import { useId } from "react"
import { Controller, useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { Loader2 } from "@/components/icons/icones"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { AddressAutocomplete } from "@/components/ui/address-autocomplete"
import { Label } from "@/components/ui/label"
import { createClientSchema, type CreateClientInput } from "@/lib/validations/client"
import { createClient, updateClient } from "@/lib/actions/client.actions"

export type EditableClient = { id: string; name: string; email: string | null; phone: string | null; address: string | null; deliveryAddress?: string | null; notes: string | null }

type ClientOption = Pick<EditableClient, "id" | "name">

interface ClientFormProps {
  client?: EditableClient
  onSuccess: (createdClient?: ClientOption) => void
}

export function ClientForm({ onSuccess, client }: ClientFormProps) {
  const formId = useId()
  const {
    register,
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
    reset,
  } = useForm<CreateClientInput>({
    resolver: zodResolver(createClientSchema),
    defaultValues: { name: client?.name ?? "", email: client?.email ?? "", phone: client?.phone ?? "", address: client?.address ?? "", deliveryAddress: client?.deliveryAddress ?? "", notes: client?.notes ?? "" },
  })

  const onSubmit = async (data: CreateClientInput) => {
    const formData = new FormData()
    Object.entries(data).forEach(([k, v]) => {
      if (v !== undefined && v !== null) formData.append(k, v)
    })

    let result: { error?: string; client?: ClientOption }
    try {
      result = client ? await updateClient(client.id, formData) : await createClient(formData)
    } catch {
      toast.error("Enregistrement impossible. Veuillez réessayer.")
      return
    }

    if (result?.error) {
      toast.error(result.error)
      return
    }

    toast.success(client ? "Client modifié avec succès !" : "Client créé avec succès !")
    reset()
    onSuccess(result.client)
  }

  return (
    <form onSubmit={(event) => {
      event.stopPropagation()
      void handleSubmit(onSubmit)(event)
    }} className="space-y-4">
      {/* Nom */}
      <div className="space-y-1.5">
        <Label htmlFor={`${formId}-name`}>Nom du client *</Label>
        <Input
          id={`${formId}-name`}
          placeholder="Entreprise Dupont, M. Martin..."
          {...register("name")}
          className={errors.name ? "border-red-400" : ""}
        />
        {errors.name && <p className="text-xs text-red-500">{errors.name.message}</p>}
      </div>

      {/* Email */}
      <div className="space-y-1.5">
        <Label htmlFor={`${formId}-email`}>Email</Label>
        <Input
          id={`${formId}-email`}
          type="email"
          placeholder="contact@client.fr"
          {...register("email")}
          className={errors.email ? "border-red-400" : ""}
        />
        {errors.email && <p className="text-xs text-red-500">{errors.email.message}</p>}
      </div>

      {/* Téléphone */}
      <div className="space-y-1.5">
        <Label htmlFor={`${formId}-phone`}>Téléphone</Label>
        <Input
          id={`${formId}-phone`}
          type="tel"
          placeholder="06 12 34 56 78"
          {...register("phone")}
        />
      </div>

      {/* Adresse */}
      <div className="space-y-1.5">
        <Label htmlFor={`${formId}-address`}>Adresse</Label>
        <Controller
          name="address"
          control={control}
          render={({ field }) => (
            <AddressAutocomplete
              id={`${formId}-address`}
              name={field.name}
              ref={field.ref}
              placeholder="12 rue des Lilas, 75001 Paris"
              value={field.value ?? ""}
              onValueChange={field.onChange}
              onBlur={field.onBlur}
            />
          )}
        />
      </div>

      {/* Adresse de livraison (21/11/2026) */}
      <div className="space-y-1.5">
        <Label htmlFor={`${formId}-deliveryAddress`}>Adresse de livraison (si différente)</Label>
        <textarea
          id={`${formId}-deliveryAddress`}
          rows={2}
          maxLength={500}
          placeholder="Reprise sur les factures et les bons de livraison"
          {...register("deliveryAddress")}
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-ring"
        />
        {errors.deliveryAddress && <p className="text-xs text-red-500">{errors.deliveryAddress.message}</p>}
      </div>

      {/* Notes */}
      <div className="space-y-1.5">
        <Label htmlFor={`${formId}-notes`}>Notes internes</Label>
        <textarea
          id={`${formId}-notes`}
          rows={3}
          placeholder="Informations utiles sur ce client..."
          {...register("notes")}
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-ring"
        />
      </div>

      {/* Bouton */}
      <div className="flex justify-end pt-2">
        <Button type="submit" disabled={isSubmitting} className="bg-pf-primary hover:bg-pf-primary/90">
          {isSubmitting ? (
            <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> {client ? "Enregistrement..." : "Création..."}</>
          ) : (
            client ? "Enregistrer les modifications" : "Créer le client"
          )}
        </Button>
      </div>
    </form>
  )
}
