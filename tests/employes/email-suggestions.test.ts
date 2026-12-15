import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, it } from "node:test"
import React, { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { EmailCompletionList } from "../../src/components/employes/EmailCompletionList"
import { EMAIL_DOMAIN_SUGGESTIONS, suggestEmailCompletions } from "../../src/lib/employes/email-suggestions"

// Le lanceur de tests compile le JSX en mode classique : même convention que employes-render.test.tsx.
;(globalThis as { React?: typeof React }).React = React

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..")
const read = (path: string) => readFileSync(join(root, path), "utf8")

describe("complétion de l'e-mail dans les formulaires employé", () => {
  it("propose les messageries demandées, sans doublon", () => {
    for (const domain of ["gmail.com", "yahoo.fr", "hotmail.fr", "hotmail.com"]) {
      assert.ok(EMAIL_DOMAIN_SUGGESTIONS.includes(domain), domain)
    }
    assert.equal(new Set(EMAIL_DOMAIN_SUGGESTIONS).size, EMAIL_DOMAIN_SUGGESTIONS.length)
    for (const domain of EMAIL_DOMAIN_SUGGESTIONS) assert.match(domain, /^[a-z0-9-]+\.[a-z]{2,}$/)
  })

  it("avant le @ : complète avec chaque domaine, dans l'ordre", () => {
    const out = suggestEmailCompletions("jean.dupont")
    assert.equal(out.length, EMAIL_DOMAIN_SUGGESTIONS.length)
    assert.deepEqual(out.slice(0, 4), ["jean.dupont@gmail.com", "jean.dupont@yahoo.fr", "jean.dupont@hotmail.fr", "jean.dupont@hotmail.com"])
    assert.equal(suggestEmailCompletions("  jean.dupont  ")[0], "jean.dupont@gmail.com")
  })

  it("après le @ : ne garde que les domaines qui commencent comme la saisie", () => {
    assert.equal(suggestEmailCompletions("jean@").length, EMAIL_DOMAIN_SUGGESTIONS.length)
    assert.deepEqual(suggestEmailCompletions("jean@ho"), ["jean@hotmail.fr", "jean@hotmail.com"])
    assert.deepEqual(suggestEmailCompletions("jean@HOTMAIL.F"), ["jean@hotmail.fr"])
    assert.deepEqual(suggestEmailCompletions("Jean.Dupont@g"), ["Jean.Dupont@gmail.com"])
  })

  it("ne propose rien quand il n'y a rien d'utile à proposer", () => {
    for (const input of ["", "   ", "@", "@gmail", "jean@gmail.com", "jean@entreprise-btp.fr", "jean@a@b", "jean dupont"]) {
      assert.deepEqual(suggestEmailCompletions(input), [], JSON.stringify(input))
    }
  })

  it("le composant rend une option par adresse proposée", () => {
    const html = renderToStaticMarkup(createElement(EmailCompletionList, { id: "liste", value: "jean@ho" }))
    assert.equal(html, '<datalist id="liste"><option value="jean@hotmail.fr"></option><option value="jean@hotmail.com"></option></datalist>')
    assert.equal(renderToStaticMarkup(createElement(EmailCompletionList, { id: "liste", value: "" })), '<datalist id="liste"></datalist>')
  })

  it("est branchée sur les deux formulaires employé", () => {
    assert.match(read("src/components/employes/EmployeForm.tsx"), /list="email-options"[\s\S]*<EmailCompletionList id="email-options"/)
    assert.match(read("src/components/employes/EmployeEditForm.tsx"), /list="email-edit-options"[\s\S]*<EmailCompletionList id="email-edit-options"/)
  })
})
