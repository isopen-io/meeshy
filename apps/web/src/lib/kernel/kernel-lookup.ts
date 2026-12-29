import { KERNEL_LIMITS } from '@meeshy/shared/types/kernel-kept';
import { kernelContentDigest, kernelObjectOf } from '@meeshy/shared/types/kernel-object';

import { partCount } from './kernel-crypto';
import { manifestOf, partDigestsOf, type KernelIncoming } from './kernel-incoming';
import { isSameLink, linkOf } from './kernel-kept';
import type { KernelEntry } from './kernel-library';
import { encodeManifest, KernelManifestTooLarge, type KernelManifest } from './kernel-manifest';

/**
 * EST-CE DÉJÀ GARDÉ ? (#26489) — cherché dans les lignes déchiffrées d'un dossier, Kernel ouvert avec le code : la
 * passerelle n'en sait rien. Une ligne peut survivre à ses octets, effacés un à un ou perdus en route : gardée avec le
 * code, elle ne se croit qu'une fois sa première et sa dernière part rouvertes. Qui ajoute sans code ne s'authentifie pas, et un média d'avant n'a pas
 * de marque : ceux-là se relisent en entier et se comparent. Un écart, un doute, un échec : on garde à côté.
 */
export type KernelLookup = {
  /** Une ligne du dossier, ouverte, et le texte de son manifeste. */
  readonly see: (entry: KernelEntry, json: string) => void;
  /** L'identifiant de la ligne qui tient ce même objet ; `null` : aucune. Ne se demande qu'une fois le dossier lu EN ENTIER. */
  readonly find: () => Promise<string | null>;
};

export type KernelEdge = 'first' | 'last';
/** L'empreinte du contenu d'une ligne, relu, ou d'une seule de ses parts ; `null` s'il ne se lit pas. */
type Reread = (entry: KernelEntry, edge?: KernelEdge) => Promise<string | null>;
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

const roomFor = (read: number): number => Math.floor(COMPARED_UP_TO / Math.max(read, LEAST_READ));

const edgesOf = (size: number): readonly KernelEdge[] => (partCount(size) > 1 ? ['first', 'last'] : ['first']);

type Search = {
  readonly size: number;
  readonly glance: (line: Line) => Glance;
  /** `digest` : celle de cette part. */
  readonly isSamePart: (digest: string, edge: KernelEdge) => boolean;
  readonly isCopy: (line: Line, digest: string) => boolean;
  readonly reread: Reread;
};

function lookup({ size, glance, isSamePart, isCopy, reread }: Search): KernelLookup {
  let same: readonly Line[] = [];
  let unproven: readonly Line[] = [];
  const stands = async ({ entry }: Line): Promise<boolean> => {
    for (const edge of edgesOf(entry.manifest.plainSize)) {
      const digest = await reread(entry, edge);
      if (digest === null || !isSamePart(digest, edge)) return false;
    }
    return true;
  };
  /** D'un gros contenu, une part déjà lue a pu partir pendant qu'on lisait les autres. */
  const isRead = async (line: Line): Promise<boolean> => {
    const digest = await reread(line.entry);
    return digest !== null && isCopy(line, digest) && (line.entry.row.partCount === 1 || (await stands(line)));
  };
  return {
    see(entry, json) {
      const line = { entry, json };
      const seen = glance(line);
      if (seen === 'same' && same.length < roomFor(Math.min(size, edgesOf(size).length * KERNEL_LIMITS.plainPartBytes))) same = [...same, line];
      if (seen === 'unproven' && unproven.length < roomFor(size)) unproven = [...unproven, line];
    },
    async find() {
      for (const line of same) if (await stands(line)) return line.entry.id;
      for (const line of unproven) if (await isRead(line)) return line.entry.id;
      return null;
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

type KeptSearch = { readonly manifest: KernelManifest; readonly contentDigest: string; readonly isSameObject: (line: Line) => boolean };

/** Un élément gardé se reconnaît à ce qu'il désigne : une story, un réel et une publication de même identifiant, ou un message modifié depuis, sont le même objet. */
function keptLookup({ manifest, contentDigest, isSameObject }: KeptSearch, reread: Reread): KernelLookup {
  const words = keptWords(encodeManifest(manifest));
  const saysTheSame = (line: Line): boolean => objectIn(line) !== null && keptWords(line.json) === words;
  return lookup({
    size: manifest.plainSize,
    glance(line) {
      if (!isSameObject(line)) return 'other';
      if (!line.entry.row.isDeposit) return 'same';
      return saysTheSame(line) ? 'unproven' : 'other';
    },
    // Le contenu d'un lien n'est qu'un bourrage, celui d'un message change avec lui : il suffit qu'il s'ouvre.
    isSamePart: () => true,
    isCopy: (_, digest) => digest === contentDigest,
    reread,
  });
}

/** Le même contenu à l'octet près, dans le même dossier, quel que soit son nom. */
function mediaLookup({ object, plainSize, mimeType }: KernelManifest & { readonly object: string }, edges: Readonly<Record<KernelEdge, string>>, reread: Reread): KernelLookup {
  return lookup({
    size: plainSize,
    glance(line) {
      const { manifest, row } = line.entry;
      if (manifest.plainSize !== plainSize) return 'other';
      const marked = row.isDeposit ? null : objectIn(line);
      if (marked !== null) return marked === object ? 'same' : 'other';
      return manifest.mimeType === mimeType ? 'unproven' : 'other';
    },
    isSamePart: (digest, edge) => digest === edges[edge],
    isCopy: (line, digest) => objectIn(line, digest) === object,
    reread,
  });
}

export type KernelIdentified = {
  /** Un média y porte la marque de son contenu, un message la sienne ; ce qui ne peut pas la porter se range sans, comme avant. */
  readonly manifest: KernelManifest;
  /** `null` : il ne s'est pas lu. */
  readonly contentDigest: string | null;
  /** `null` : rien ne désigne cet élément, il se garde sans rien chercher. */
  readonly lookup: (reread: Reread) => KernelLookup | null;
};

/** Trop lourd avec elle, le manifeste se passe de sa marque : le message se garde quand même. */
function markedWith(manifest: KernelManifest, object: string): KernelManifest {
  const marked = { ...manifest, object };
  try {
    encodeManifest(marked);
    return marked;
  } catch (error) {
    if (error instanceof KernelManifestTooLarge) return manifest;
    throw error;
  }
}

/** `check` lève quand il ne faut plus rien lire. */
export async function identified(incoming: KernelIncoming, addedAtMs: number, check: () => void): Promise<KernelIdentified> {
  const { category: folder, link, message, source } = incoming;
  const manifest = manifestOf(incoming, addedAtMs);
  const digests = await partDigestsOf(source, check).catch(() => null);
  check();
  if (digests === null) return { manifest, contentDigest: null, lookup: () => null };
  const contentDigest = await kernelContentDigest(digests);
  if (link !== undefined) {
    const isSameObject = ({ entry: { kept } }: Line): boolean => kept !== undefined && isSameLink(link, linkOf(kept));
    return { manifest, contentDigest, lookup: (reread) => keptLookup({ manifest, contentDigest, isSameObject }, reread) };
  }
  const object = kernelObjectOf({ folder, json: encodeManifest(manifest), partCount: partCount(source.size), contentDigest })?.object;
  if (object === undefined) return { manifest, contentDigest, lookup: () => null };
  if (message !== undefined) {
    const { messageId } = message.body.ref;
    // L'identifiant d'abord : la loi relit tout le manifeste, une ligne n'y passe que si elle dit être ce message.
    const isSameObject = (line: Line): boolean => {
      const { kept } = line.entry;
      return kept?.state === 'ok' && kept.kind === 'message' && kept.body.ref.messageId === messageId && objectIn(line) === object;
    };
    return { manifest: markedWith(manifest, object), contentDigest, lookup: (reread) => keptLookup({ manifest, contentDigest, isSameObject }, reread) };
  }
  const marked = { ...manifest, object };
  const edges = { first: await kernelContentDigest(digests.slice(0, 1)), last: await kernelContentDigest(digests.slice(-1)) };
  return { manifest: marked, contentDigest, lookup: (reread) => mediaLookup(marked, edges, reread) };
}
