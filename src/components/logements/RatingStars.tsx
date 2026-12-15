/** Note de l'équipe sur 5, en étoiles. Rien d'affiché tant que le lieu n'est pas noté. */
export function RatingStars({ value }: { value: number | null }) {
  if (value === null) return <p className="text-xs text-slate-400">Pas encore noté</p>
  return (
    <p className="text-sm leading-none" aria-label={`Noté ${value} sur 5`}>
      <span className="text-amber-500" aria-hidden>{"★".repeat(value)}</span>
      <span className="text-slate-300" aria-hidden>{"★".repeat(5 - value)}</span>
    </p>
  )
}
