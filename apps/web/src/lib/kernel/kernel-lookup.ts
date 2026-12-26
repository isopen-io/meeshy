import { kernelObjectOf } from '@meeshy/shared/types/kernel-object';

import { partCount } from './kernel-crypto';
import { contentDigestOf, manifestOf, type KernelIncoming } from './kernel-incoming';
import { isSameLink, linkOf, type KernelLinkTarget } from './kernel-kept';
import type { KernelEntry } from './kernel-library';
import { encodeManifest, type KernelManifest } from './kernel-manifest';

/**
 * EST-CE DÉJÀ GARDÉ ? (#26489) — cherché dans les lignes déchiffrées d'un dossier, Kernel ouvert avec le code : la
 * passerelle n'en sait rien. Mêmes règles que `KernelLookup.swift`. Une ligne gardée avec le code se croit. Qui ajoute sans
 * code ne s'authentifie pas, et un média d'avant n'a pas de marque : ceux-là se relisent en entier et se comparent. Un
 * écart, un doute, un échec : on garde à côté.
 */
export type KernelLookup = {
  /** Une ligne du dossier, ouverte, et le texte de son manifeste. */
  readonly see: (entry: KernelEntry, json: string) => void;
  /** Ne se demande qu'une fois le dossier lu EN ENTIER. */
  readonly holds: () => Promise<boolean>;
};

/** L'empreinte du contenu d'une ligne, relu ; `null` s'il ne se lit pas. */
type Reread = (entry: KernelEntry) => Promise<string | null>;
type Line = { readonly entry: KernelEntry; readonly json: string };
/** Ce que dit une ligne sans relire son contenu. `unproven` : il faut le relire. */
type Glance = 'same' | 'other' | 'unproven';

const MIB = 1_048_576;
/** Ce qu'une recherche relit au plus. */
const COMPARED_UP_TO = 64 * MIB;
/** Une ligne relue compte pour au moins cela : des milliers de petits leurres ne retiennent pas l'ajout. */
const LEAST_READ = MIB;

const objectIn = ({ entry: { row }, json }: Line, contentDigest?: string): string | null =>
  kernelObjectOf({ folder: row.category, json, partCount: row.partCount, ...(contentDigest === undefined ? {} : { contentDigest }) })?.object ?? null;

function lookup({ size, glance, isCopy, reread }: { readonly size: number; readonly glance: (line: Line) => Glance; readonly isCopy: (line: Line, digest: string) => boolean; readonly reread: Reread }): KernelLookup {
  const room = Math.floor(COMPARED_UP_TO / Math.max(size, LEAST_READ));
  let isHere = false;
  let unproven: readonly Line[] = [];
  return {
    see(entry, json) {
      const line = { entry, json };
      const seen = glance(line);
      if (seen === 'same') isHere = true;
      if (seen === 'unproven' && unproven.length < room) unproven = [...unproven, line];
    },
    async holds() {
      if (isHere) return true;
      for (const line of unproven) {
        const digest = await reread(line.entry);
        if (digest !== null && isCopy(line, digest)) return true;
      }
      return false;
    },
  };
}

type Fields = Readonly<Record<string, unknown>>;
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const without = (fields: Fields, gone: readonly string[]): Fields => Object.fromEntries(Object.entries(fields).filter(([key]) => !gone.includes(key)));
/** L'ordre des clés ne compte pas ; tout le reste, si. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_, held: unknown) => (isFields(held) ? Object.fromEntries(Object.entries(held).toSorted(([a], [b]) => (a < b ? -1 : 1))) : held));

/** Le manifeste d'un élément gardé, sans ce qui change d'une garde à l'autre. Sa taille compte : mensongère, elle rendrait le contenu illisible. */
function keptWords(json: string): string | null {
  const manifest: unknown = JSON.parse(json);
  if (!isFields(manifest) || !isFields(manifest.kept) || !isFields(manifest.kept.body)) return null;
  return canonical({ ...without(manifest, ['addedAt', 'pad', 'object']), kept: { ...manifest.kept, body: without(manifest.kept.body, ['keptAt']) } });
}

/** Une story, un réel et une publication de même identifiant sont le même objet. */
function linkLookup(link: KernelLinkTarget, manifest: KernelManifest, contentDigest: string, reread: Reread): KernelLookup {
  const words = keptWords(encodeManifest(manifest));
  const saysTheSame = (line: Line): boolean => objectIn(line) !== null && keptWords(line.json) === words;
  return lookup({
    size: manifest.plainSize,
    glance(line) {
      const { kept, row } = line.entry;
      if (kept === undefined || !isSameLink(link, linkOf(kept))) return 'other';
      if (!row.isDeposit) return 'same';
      return saysTheSame(line) ? 'unproven' : 'other';
    },
    isCopy: (_, digest) => digest === contentDigest,
    reread,
  });
}

/** Le même contenu à l'octet près, dans le même dossier, quel que soit son nom. */
function mediaLookup({ object, plainSize, mimeType }: KernelManifest & { readonly object: string }, reread: Reread): KernelLookup {
  return lookup({
    size: plainSize,
    glance(line) {
      const { manifest, row } = line.entry;
      if (manifest.plainSize !== plainSize) return 'other';
      const marked = row.isDeposit ? null : objectIn(line);
      if (marked !== null) return marked === object ? 'same' : 'other';
      return manifest.mimeType === mimeType ? 'unproven' : 'other';
    },
    isCopy: (line, digest) => objectIn(line, digest) === object,
    reread,
  });
}

export type KernelIdentified = {
  /** Un média y porte la marque de son contenu ; ce qui ne peut pas la porter se range sans, comme avant. */
  readonly manifest: KernelManifest;
  /** `null` : rien ne désigne cet élément, il se garde sans rien chercher. */
  readonly lookup: (reread: Reread) => KernelLookup | null;
};

/** `check` lève quand il ne faut plus rien lire. */
export async function identified(incoming: KernelIncoming, addedAtMs: number, check: () => void): Promise<KernelIdentified> {
  const { category: folder, link, source } = incoming;
  const manifest = manifestOf(incoming, addedAtMs);
  const contentDigest = await contentDigestOf(source, check).catch(() => null);
  check();
  if (contentDigest === null) return { manifest, lookup: () => null };
  if (link !== undefined) return { manifest, lookup: (reread) => linkLookup(link, manifest, contentDigest, reread) };
  const object = kernelObjectOf({ folder, json: encodeManifest(manifest), partCount: partCount(source.size), contentDigest })?.object;
  if (object === undefined) return { manifest, lookup: () => null };
  const marked = { ...manifest, object };
  return { manifest: marked, lookup: (reread) => mediaLookup(marked, reread) };
}
