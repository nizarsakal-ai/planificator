import { test } from "node:test"
import assert from "node:assert/strict"
import { housingDashboardSummary, housingDashboardText } from "../../src/lib/housing/housing-dashboard"

const need = (teamId: string) => ({ teamId }) as never
const stay = () => ({}) as never

test("tableau de bord logements : rien à signaler → null", () => {
  assert.equal(housingDashboardSummary({ needs: [], staysToCheck: [] }), null)
})

test("tableau de bord logements : équipes comptées une fois, séjours à vérifier, accords", () => {
  const s = housingDashboardSummary({ needs: [need("t1"), need("t1"), need("t2")], staysToCheck: [stay()] })!
  assert.deepEqual(s, { teamsWithoutHousing: 2, staysToCheck: 1, horizonDays: 14 })
  assert.equal(housingDashboardText(s), "2 équipes sans logement dans les 14 prochains jours · 1 séjour à vérifier")
  assert.equal(
    housingDashboardText(housingDashboardSummary({ needs: [need("t1")], staysToCheck: [] })!),
    "1 équipe sans logement dans les 14 prochains jours",
  )
  assert.equal(housingDashboardText(housingDashboardSummary({ needs: [], staysToCheck: [stay(), stay()] })!), "2 séjours à vérifier")
})
