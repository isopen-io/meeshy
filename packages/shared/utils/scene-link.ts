/**
 * LE LIEN POSÉ SUR UNE SCÈNE (#25072) — un post, un réel ou une story porte une adresse
 * qu'on touche à la lecture, posée depuis la palette des stickers comme un sticker.
 *
 * Le lien voyage dans un sticker à GABARIT (`templateId: 'link.*'`), son adresse dans
 * l'emplacement `linkUrl`. Ce choix garde la rétrocompatibilité dans les deux sens : un
 * serveur ou un lecteur qui ne connaît pas le gabarit voit un sticker ordinaire et rend
 * son emoji de repli (🔗), sans kind nouveau que l'ancien contrat refuserait.
 *
 * Fail-closed : seules `https` et `http` s'ouvrent. Aucun identifiant dans l'adresse
 * (hameçonnage `https://banque.fr@pirate.io`), aucun blanc ni caractère de contrôle,
 * 2 048 caractères au plus. Miroir iOS : `SceneLink.safeURL` (MeeshySDK), mêmes vecteurs.
 */

export const SCENE_LINK_URL_SLOT = 'linkUrl' as const;
export const SCENE_LINK_URL_MAX_LENGTH = 2048;

const WEB_PROTOCOLS: readonly string[] = ['https:', 'http:'];
const BLANK_OR_CONTROL = /[\s\u0000-\u001f\u007f]/;

export function isSafeSceneLinkUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  if (raw.length === 0 || raw.length > SCENE_LINK_URL_MAX_LENGTH) return false;
  if (BLANK_OR_CONTROL.test(raw)) return false;
  const parsed = parseUrl(raw);
  if (parsed === null) return false;
  if (!WEB_PROTOCOLS.includes(parsed.protocol)) return false;
  if (parsed.username !== '' || parsed.password !== '') return false;
  return parsed.hostname.length > 0;
}

function parseUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/** Les emplacements d'un sticker : un lien présent doit être sûr ; son absence ne dit rien. */
export function sceneLinkSlotIssues(slots: unknown): string[] {
  if (typeof slots !== 'object' || slots === null) return [];
  const url = (slots as Record<string, unknown>)[SCENE_LINK_URL_SLOT];
  if (url === undefined || url === null) return [];
  return isSafeSceneLinkUrl(url) ? [] : ['SCENE_LINK_UNSAFE'];
}

/** La même règle, lue sur un objet de scène v3 : seul un sticker porte des emplacements. */
export function sceneLinkPayloadIssues(kind: string, payload: Record<string, unknown>): string[] {
  if (kind !== 'sticker') return [];
  return sceneLinkSlotIssues(payload['slots']);
}
