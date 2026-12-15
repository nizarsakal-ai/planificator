/**
 * Couleurs du tableau de bord financier, partagées entre les composants serveur et les graphiques client.
 * Module volontairement SANS "use client" : une valeur exportée d'un module client n'est, côté serveur, qu'une
 * référence opaque (les couleurs y valaient `undefined` et les camemberts sortaient en noir).
 * Valeurs hexadécimales et non variables CSS : elles finissent dans des attributs SVG `fill`.
 */
export const FINANCE_COLORS = {
  paid: "#22c55e",
  upcoming: "#f59e0b",
  overdue: "#ef4444",
  unknown: "#94a3b8",
  pending: "#5062e6",
  accepted: "#22c55e",
  refused: "#ef4444",
  expired: "#94a3b8",
  quoted: "#cbd5e1",
} as const
