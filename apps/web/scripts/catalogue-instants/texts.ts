/**
 * « TON TEXTE » DANS SES CONTENANTS (#23609) — la planche écrit le texte de
 * l'utilisateur dans seize contenants. Le catalogue les dessine avec un texte
 * fixe (« Touche pas à / mon frère »), sans donnée déclarée. Chaque contenant
 * désigne ici UN dessin dont toutes les lignes se relisent ; ses lignes
 * deviennent un seul emplacement `texte`, et le texte saisi s'y répartit
 * (`catalogueInstantFlow`).
 *
 * Billet, bombe, affiche et ordonnance n'ont pas encore de dessin dont le
 * texte se relit : #23610.
 */
import type { CatalogueInstantFlow } from '@meeshy/shared/types/sticker-catalogue-instants';

export const TEXT_CONTAINERS: Readonly<Record<string, string>> = {
  'papier déchiré': 'fait-main.fratrie-dis-rien-a-maman',
  'post-it': 'fait-main.fratrie-fais-pas-comme-moi',
  bulle: 'fait-main.fratrie-touche-pas-a-mon-frere',
  néon: 'fait-main.amour-pour-toujours',
  BD: 'fait-main.amis-on-se-capte',
  craie: 'fait-main.ingenieur-ship-it',
  carnet: 'fait-main.parent-rentre-pas-tard',
  étiquette: 'fait-main.travail-asap',
  tampon: 'fait-main.medecin-fin-de-garde',
  'peinture fraîche': 'moqueurs.malaise-peinture',
  aquarelle: 'fait-main.amour-je-pense-a-toi',
  tag: 'fait-main.amis-on-sort-ce-soir',
};

const containers = new Set(Object.values(TEXT_CONTAINERS));

export const isTextContainer = (id: string): boolean => containers.has(id);

export type FlowLine = { readonly key: string; readonly width: number };

/** Les lignes d'un contenant, dans l'ordre du dessin, et la part du texte que chacune écrit. */
export function flowsOf(lines: readonly FlowLine[]): readonly { readonly key: string; readonly flow: CatalogueInstantFlow }[] {
  const widths = lines.map((line) => Math.round(line.width * 100) / 100);
  return lines.map((line, index) => ({ key: line.key, flow: { index, widths } }));
}
