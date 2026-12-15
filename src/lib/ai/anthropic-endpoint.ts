/**
 * Adresse du service d'IA (Anthropic), fixée dans le code.
 *
 * Le SDK `@anthropic-ai/sdk` lit sinon la variable d'environnement `ANTHROPIC_BASE_URL` : une valeur posée par erreur
 * (ou par malveillance) enverrait les données vers un autre serveur. Chaque `new Anthropic(...)` doit passer
 * `baseURL: ANTHROPIC_API_BASE_URL` (vérifié par tests/ai/anthropic-base-url.test.ts).
 */
export const ANTHROPIC_API_BASE_URL = "https://api.anthropic.com"
