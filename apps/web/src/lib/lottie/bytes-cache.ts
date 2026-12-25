import type { LottieBytesLoader } from './sources';

/**
 * **LES OCTETS PARTAGÉS** (#10815) — une même couche (le même contour posé sur
 * trente rangées) se charge et se vérifie UNE fois : la promesse est retenue
 * par clé, dans un cache borné où la clé la moins récemment servie part la
 * première. Un échec (`null` ou rejet) n'est pas retenu : la couche suivante
 * réessaie. Les octets sont relus, jamais modifiés.
 *
 * `peek` rend SANS ATTENDRE les octets d'une clé déjà chargée (#26350) : un
 * hôte qui les trouve là peint son film dès son premier rendu, au lieu de
 * repasser par son attente à chaque montage.
 */
export type LottieBytesCache = ((key: string, load: LottieBytesLoader) => LottieBytesLoader) & {
  readonly peek: (key: string) => Uint8Array | undefined;
};

export function createLottieBytesCache(capacity: number): LottieBytesCache {
  const entries = new Map<string, Promise<Uint8Array | null>>();
  const settled = new Map<string, Uint8Array>();

  const drop = (key: string): void => {
    entries.delete(key);
    settled.delete(key);
  };

  const forget = (key: string, pending: Promise<Uint8Array | null>): void => {
    if (entries.get(key) === pending) drop(key);
  };

  const keep = (key: string, pending: Promise<Uint8Array | null>, bytes: Uint8Array): void => {
    if (entries.get(key) === pending) settled.set(key, bytes);
  };

  const cached = (key: string, load: LottieBytesLoader): LottieBytesLoader => () => {
    const known = entries.get(key);
    if (known !== undefined) {
      entries.delete(key);
      entries.set(key, known);
      return known;
    }
    const pending = load();
    entries.set(key, pending);
    pending.then(
      (bytes) => (bytes === null ? forget(key, pending) : keep(key, pending, bytes)),
      () => forget(key, pending),
    );
    [...entries.keys()].slice(0, Math.max(0, entries.size - capacity)).forEach(drop);
    return pending;
  };

  return Object.assign(cached, { peek: (key: string): Uint8Array | undefined => settled.get(key) });
}

export const sharedLottieBytes: LottieBytesCache = createLottieBytesCache(24);
