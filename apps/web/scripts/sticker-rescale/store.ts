/**
 * LE MAGASIN ADRESSÉ PAR CONTENU (#23144) — `services/gateway/assets/packs/`,
 * partagé avec les packs d'apparence, les cadres de gloire et les WebP du
 * catalogue. Un film y est un fichier `<sha16>.lottie`, écrit UNE fois quel
 * que soit le nombre d'identités qui le citent : les variantes de langue d'un
 * dessin sans texte partagent leur actif.
 *
 * La conversion n'en retire RIEN. Un actif que l'index ne cite plus peut être
 * cité ailleurs : par une version de pack publiée, que la passerelle sert
 * sans expiration (`packages/shared/design/sticker-packs/packs.json`, ses
 * versions quittées dans `retained.json`), ou par un autre registre du
 * magasin. Le témoin des orphelins
 * (`packages/shared/__tests__/glory-frames-generated.test.ts`) dit ce que plus
 * aucun registre n'engage ; le retirer est une décision.
 */
import type { FilmConversion } from './convert';

/** Les fichiers à écrire, un par adresse ; deux contenus sous la même adresse lèvent. */
export function storeFiles(conversions: readonly FilmConversion[]): ReadonlyMap<string, Uint8Array> {
  return conversions.reduce<ReadonlyMap<string, Uint8Array>>((files, conversion) => {
    if (!conversion.ok) return files;
    const { src } = conversion.asset;
    const known = files.get(src);
    if (known === undefined) return new Map([...files, [src, conversion.packed]]);
    if (Buffer.from(known).equals(Buffer.from(conversion.packed))) return files;
    throw new Error(`deux films différents sous la même adresse : ${src}`);
  }, new Map());
}

export type StoreDrift = {
  /** Une adresse à écrire, absente du magasin. */
  readonly missing: readonly string[];
  /** Une adresse dont les octets du magasin ne sont pas ceux de la conversion. */
  readonly changed: readonly string[];
  /** Un fichier que l'index précédent citait, que la conversion ne cite plus, et qui est encore au magasin. */
  readonly uncited: readonly string[];
};

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => Buffer.from(a).equals(Buffer.from(b));

/** Ce qui sépare le magasin de ce que la conversion écrit. */
export function storeDrift(o: {
  readonly planned: ReadonlyMap<string, Uint8Array>;
  readonly previous: readonly string[];
  readonly read: (src: string) => Uint8Array | null;
}): StoreDrift {
  const present = [...o.planned].map(([src, bytes]) => ({ src, bytes, found: o.read(src) }));
  return {
    missing: present.filter(({ found }) => found === null).map(({ src }) => src),
    changed: present.filter(({ bytes, found }) => found !== null && !sameBytes(bytes, found)).map(({ src }) => src),
    uncited: [...new Set(o.previous)].filter((src) => !o.planned.has(src) && o.read(src) !== null),
  };
}

export type StoreWrites = {
  /** Les adresses à écrire au magasin. */
  readonly files: readonly string[];
  /** L'index est-il à réécrire ? */
  readonly index: boolean;
};

/**
 * Ce que la conversion écrit. Un film refusé, ou une identité que l'index
 * précédent portait et que la conversion perd, n'écrit RIEN : l'index réécrit
 * sans elle perdrait une identité que des messages citent déjà, et la sortie
 * 1 de la commande ne la rendrait pas.
 */
export function storeWrites(o: { readonly drift: StoreDrift; readonly indexStale: boolean; readonly refused: number; readonly lost: number }): StoreWrites {
  if (o.refused > 0 || o.lost > 0) return { files: [], index: false };
  return { files: [...o.drift.missing, ...o.drift.changed], index: o.indexStale };
}
