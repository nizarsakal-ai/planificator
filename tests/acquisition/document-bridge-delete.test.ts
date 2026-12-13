process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test"

import { describe, it } from "node:test"
import assert from "node:assert/strict"
import { shouldDeleteObjectStorageOnDocumentDelete } from "@/lib/documents/document-delete.policy"

describe("document bridge delete policy", () => {
  it("bridgé → aucune suppression d'objet", () => {
    assert.equal(
      shouldDeleteObjectStorageOnDocumentDelete({
        sourceAcquisitionAttachmentId: "att-1",
        url: "/api/fichiers/companies/c1/documents/w1/u.pdf",
      }),
      false
    )
  })

  it("upload classique OVH (/api/fichiers) → suppression autorisée", () => {
    assert.equal(
      shouldDeleteObjectStorageOnDocumentDelete({
        sourceAcquisitionAttachmentId: null,
        url: "/api/fichiers/companies/c1/documents/w1/u.pdf",
      }),
      true
    )
  })

  it("url null sans bridge → pas de suppression", () => {
    assert.equal(
      shouldDeleteObjectStorageOnDocumentDelete({
        sourceAcquisitionAttachmentId: null,
        url: null,
      }),
      false
    )
  })

  it("adresse externe → pas de suppression", () => {
    assert.equal(
      shouldDeleteObjectStorageOnDocumentDelete({
        sourceAcquisitionAttachmentId: null,
        url: "https://files.example.test/raw/upload/v1/file.pdf",
      }),
      false
    )
  })
})
