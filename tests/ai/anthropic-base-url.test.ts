/**
 * Chaque client Anthropic fixe son adresse (`baseURL`) : la variable d'environnement ANTHROPIC_BASE_URL ne peut pas
 * détourner les données vers un autre serveur.
 */
import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { ANTHROPIC_API_BASE_URL } from "@/lib/ai/anthropic-endpoint"

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.(ts|tsx|js|mjs|cjs)$/.test(name) ? [path] : []
  })
}

/** Arguments d'un appel `new Anthropic(...)` : du premier « ( » à la parenthèse fermante correspondante. */
function constructorArgs(src: string, start: number): string {
  let depth = 0
  for (let i = src.indexOf("(", start); i < src.length; i++) {
    if (src[i] === "(") depth++
    else if (src[i] === ")" && --depth === 0) return src.slice(start, i + 1)
  }
  return src.slice(start)
}

describe("adresse du service d'IA fixée", () => {
  it("l'adresse est celle d'Anthropic", () => {
    assert.equal(ANTHROPIC_API_BASE_URL, "https://api.anthropic.com")
  })

  it("aucun `new Anthropic(` sans baseURL fixée", () => {
    const sites: string[] = []
    for (const file of [...sourceFiles("src"), ...sourceFiles("scripts").filter((f) => !f.includes("verification"))]) {
      if (file.endsWith("anthropic-endpoint.ts")) continue // la règle y est seulement décrite
      const src = readFileSync(file, "utf8")
      for (const m of src.matchAll(/new Anthropic\s*\(/g)) {
        const args = constructorArgs(src, m.index!)
        sites.push(file)
        assert.match(args, /baseURL:\s*ANTHROPIC_API_BASE_URL/, `${file} : new Anthropic(...) sans baseURL: ANTHROPIC_API_BASE_URL`)
      }
    }
    // 7 depuis décembre 2026 : la lecture séparée des lignes d'achat a été fusionnée dans l'extraction comptable.
    assert.ok(sites.length >= 7, `trop peu de clients trouvés (${sites.length}) : le test ne voit plus le code`)
  })
})
