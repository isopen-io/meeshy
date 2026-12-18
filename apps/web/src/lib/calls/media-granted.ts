/**
 * **LE MÉDIA D'UNE SONNERIE NE POSE JAMAIS LA QUESTION** (#24457) — il ne s'ouvre pendant
 * que l'appel sonne que si le navigateur a DÉJÀ accordé le micro (et la caméra d'un appel
 * vidéo). Sans `navigator.permissions`, ou sur une réponse autre que `granted`, le
 * décroché ouvre le média lui-même, comme avant.
 */

type PermissionQuery = (descriptor: { readonly name: PermissionName }) => Promise<{ readonly state: string }>;

const granted = async (query: PermissionQuery, name: 'microphone' | 'camera'): Promise<boolean> => {
  try {
    return (await query({ name: name as PermissionName })).state === 'granted';
  } catch {
    return false;
  }
};

export async function callMediaGranted(query: PermissionQuery | null, video: boolean): Promise<boolean> {
  if (query === null) return false;
  if (!(await granted(query, 'microphone'))) return false;
  return !video || granted(query, 'camera');
}

export const browserMediaGranted = (video: boolean): Promise<boolean> =>
  callMediaGranted(typeof navigator === 'undefined' || navigator.permissions === undefined ? null : (descriptor) => navigator.permissions.query(descriptor), video);
