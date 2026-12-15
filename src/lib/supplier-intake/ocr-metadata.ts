/** Raw OCR text is not part of the validated browser-to-server metadata contract. */
export function supplierOcrMetadata(ocr: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!ocr) return null
  // Le code postal et les établissements proposés ne servent qu'à l'écran de saisie : ils ne sont pas enregistrés.
  const { rawText: _rawText, postalCode: _postalCode, siretCandidates: _siretCandidates, ...metadata } = ocr
  return metadata
}
