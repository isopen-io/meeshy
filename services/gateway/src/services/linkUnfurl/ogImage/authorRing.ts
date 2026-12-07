/**
 * LA DÉCORATION D'AVATAR QUE L'IMAGE D'APERÇU DESSINE (#22628).
 *
 * Le contour équipé (`User.equippedAvatarRing`, `"<pack>/<item>"`) se résout comme
 * partout où il est SERVI (`participantProfileDecor` : registre courant, pack masqué
 * compris, élément connu du contrat), puis son DESSIN se lit dans le contrat du pack,
 * au magasin de la passerelle (`assets/packs/<sha16>.json`), vérifié contre son
 * empreinte. Le rendu est celui de référence (`avatarRingSvg`) : le trait et
 * l'ornement FIXES. Les films illustrés (`decor.back` / `decor.front`) et la couche
 * Lottie ne se dessinent pas dans une image fixe ; l'anneau fixe, leur image de repli
 * sur tous les clients, les représente.
 *
 * Un contour d'un pack COMMUNAUTAIRE (contrat en base, pas au magasin) ne se lit pas
 * ici : `null`, l'avatar sans décoration. Tout échec rend `null`, jamais une erreur.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseAvatarRingPackContract, type AvatarRingDesign } from '@meeshy/shared/types/avatar-ring-design';
import type { PackIndexEntry } from '@meeshy/shared/types/content-pack-index';
import { participantProfileDecor } from '../../appearance/profileDecor';
import { resolvePackAssetsDir, startupPackIndex, type PackIndex } from '../../packs/PackIndex';

export type OgRingSources = {
  readonly index: () => PackIndex;
  /** Le texte du contrat `src` du magasin, s'il existe et que son empreinte est `sha256`. */
  readonly readContract: (src: string, sha256: string) => string | null;
};

const CONTRACT_SRC = /^[0-9a-f]{16}\.json$/;

const contracts = new Map<string, string | null>();

function readStoredContract(src: string, sha256: string): string | null {
  if (!CONTRACT_SRC.test(src)) return null;
  const key = `${src}:${sha256}`;
  if (contracts.has(key)) return contracts.get(key) ?? null;
  const text = (() => {
    try {
      const raw = readFileSync(join(resolvePackAssetsDir(), src), 'utf8');
      return createHash('sha256').update(raw, 'utf8').digest('hex') === sha256 ? raw : null;
    } catch {
      return null;
    }
  })();
  contracts.set(key, text);
  return text;
}

const DEFAULT_SOURCES: OgRingSources = { index: startupPackIndex, readContract: readStoredContract };

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
};

export function ogAuthorRingOf(stored: string | null | undefined, sources: OgRingSources = DEFAULT_SOURCES): AvatarRingDesign | null {
  const index = sources.index();
  const served = participantProfileDecor(index, { equippedAvatarRing: stored })?.avatarRing;
  if (served === undefined) return null;
  const entry: PackIndexEntry | undefined = index.entries('avatar-ring').find((candidate) => candidate.slug === served.pack);
  if (entry === undefined) return null;
  const text = sources.readContract(entry.contract.src, entry.contract.sha256);
  if (text === null) return null;
  return parseAvatarRingPackContract(parseJson(text))?.rings.find((ring) => ring.key === served.item) ?? null;
}
