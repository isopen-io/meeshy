/**
 * **LE CANAL DE CONTRÔLE DE L'APERÇU** (#8796) — le contrat fixé par iOS (`WebRTCGroupPeerLink.controlChannelLabel`,
 * `CallPreviewControlMessage`, #8800) et repris par Android (`CallPreviewControl`). L'APPELANT ouvre ce canal sur
 * son lien d'aperçu avant sa première offre ; l'APPELÉ l'adopte et y écrit `{"audible": true|false}` à chaque
 * bascule du son, et dès son ouverture. Une trame illisible ne dit rien.
 */
export const PREVIEW_CONTROL_LABEL = 'meeshy-preview-control';

export const encodePreviewControl = (audible: boolean): string => JSON.stringify({ audible });

const textOf = (raw: unknown): string | null => {
  if (typeof raw === 'string') return raw;
  if (raw instanceof ArrayBuffer || ArrayBuffer.isView(raw)) return new TextDecoder().decode(raw);
  return null;
};

export function decodePreviewControl(raw: unknown): boolean | null {
  const text = textOf(raw);
  if (text === null) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const audible = (parsed as Record<string, unknown>).audible;
    return typeof audible === 'boolean' ? audible : null;
  } catch {
    return null;
  }
}
