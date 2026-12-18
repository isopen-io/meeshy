// scripts/staging/lib/e2ee-content.mjs
//
// Le CLAIR qu'un envoi E2EE chiffre, construit À L'OCTET PRÈS comme les clients.
// MIROIR de `packages/shared/types/e2ee-content.ts` (`encodeE2EEContent`,
// `padE2EEPlaintext`, `E2EE_PADDING_TIERS`) et de `E2EEContent.swift` /
// `E2eeContent.kt`. Ce n'est PAS une primitive cryptographique : rien qu'un JSON
// canonique (clés triées, aucun champ nul écrit) suivi d'espaces 0x20 jusqu'au
// palier. L'authenticité vient de libsignal.
//
// Le test `__tests__/e2ee-rotate-contact-identity.test.mjs` ancre cet encodeur
// sur le vecteur partagé `packages/shared/fixtures/e2ee-content/content.vectors.json`,
// de sorte qu'une dérive avec la source de vérité ROUGISSE.

export const E2EE_CONTENT_VERSION = 1;
export const E2EE_PADDING_TIERS = [256, 1024, 4096, 16384];
export const E2EE_PADDING_STEP = 16384;
export const E2EE_PADDING_CIPHER_OVERHEAD = 2048;
const PADDING_ENVELOPE_BYTES = 64 * 1024;
const PADDING_TOTAL_BYTES = 512 * 1024;
const SPACE = 0x20;

/** JSON canonique : clés triées, aucune valeur nulle/undefined écrite. */
export function canonicalContentJson(content) {
  const sorted = {};
  for (const key of Object.keys(content).sort()) {
    const value = content[key];
    if (value === undefined || value === null) continue;
    sorted[key] = value;
  }
  return JSON.stringify(sorted);
}

/** Le plus grand clair que `recipients` enveloppes portent sous les deux plafonds. */
export function paddingCeiling(recipients) {
  return Math.min(PADDING_ENVELOPE_BYTES, Math.floor(PADDING_TOTAL_BYTES / Math.max(recipients, 1))) - E2EE_PADDING_CIPHER_OVERHEAD;
}

/** La taille d'un clair une fois rempli pour `recipients` enveloppes. */
export function paddedLength(length, recipients) {
  const ceiling = paddingCeiling(recipients);
  if (length > ceiling) return length;
  const tier = E2EE_PADDING_TIERS.find((value) => value >= length);
  const bucket = tier ?? Math.ceil(length / E2EE_PADDING_STEP) * E2EE_PADDING_STEP;
  return Math.min(bucket, ceiling);
}

/** Le JSON canonique UTF-8 suivi d'espaces jusqu'au palier. */
export function padPlaintext(canonicalJson, recipients) {
  const bytes = new TextEncoder().encode(canonicalJson);
  const target = paddedLength(bytes.length, recipients);
  if (target <= bytes.length) return bytes;
  const padded = new Uint8Array(target).fill(SPACE);
  padded.set(bytes);
  return padded;
}

/**
 * Le clair rempli d'un message E2EE v1, signé de son auteur (`authorUserId` /
 * `authorDeviceId`) — ce que l'ouvreur du destinataire confronte à l'enveloppe.
 */
export function buildMessagePlaintext(params) {
  const content = {
    v: E2EE_CONTENT_VERSION,
    text: params.text,
    language: params.language,
    conversationId: params.conversationId,
    clientMessageId: params.clientMessageId,
    sentAt: params.sentAtMillis,
    authorUserId: params.authorUserId,
    authorDeviceId: params.authorDeviceId,
  };
  return padPlaintext(canonicalContentJson(content), params.recipients ?? 1);
}
