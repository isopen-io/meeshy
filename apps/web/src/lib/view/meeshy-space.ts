import { isContentKind } from '@meeshy/shared/utils/content-link';

import type { AttachmentFamily } from '@/lib/api/conversation-attachments';
import type { SceneKind, SceneMedia } from '@/lib/api/media-library';
import { publicationShareUrl } from '@/lib/feed/share-url';
import { isStoryExpired } from '@/lib/stories/playback';

import { appendToComposerText } from './composer-insert';

/** Les puces de l'onglet Meeshy, dans l'ordre des apps (`MeeshySpaceFilter`). */
const SPACE_FILTERS = ['scene', 'story', 'reel', 'post', 'conversation', 'media', 'audio', 'document', 'link'] as const;
export type SpaceFilter = (typeof SPACE_FILTERS)[number];

export type SpaceSource =
  | { readonly from: 'scenes'; readonly kinds: readonly SceneKind[] }
  | { readonly from: 'conversations'; readonly family: AttachmentFamily | null }
  | { readonly from: 'links' };

export const SPACE_SOURCES: Readonly<Record<SpaceFilter, SpaceSource>> = {
  scene: { from: 'scenes', kinds: ['story', 'reel', 'post'] },
  story: { from: 'scenes', kinds: ['story'] },
  reel: { from: 'scenes', kinds: ['reel'] },
  post: { from: 'scenes', kinds: ['post'] },
  conversation: { from: 'conversations', family: null },
  media: { from: 'conversations', family: 'media' },
  audio: { from: 'conversations', family: 'audio' },
  document: { from: 'conversations', family: 'document' },
  link: { from: 'links' },
};

/** Ce qui ne peut rien montrer n'a pas de puce : sans Scènes servies, ou hors d'une conversation dont les liens se lisent. */
export const servedSpaceFilters = ({ hasScenes, hasLinks }: { readonly hasScenes: boolean; readonly hasLinks: boolean }): readonly SpaceFilter[] =>
  SPACE_FILTERS.filter((filter) => {
    const { from } = SPACE_SOURCES[filter];
    return from === 'scenes' ? hasScenes : from === 'links' ? hasLinks : true;
  });

/** Une de mes publications et ses médias, telle que l'iPhone la range (`MeeshySpaceSection`). */
export type SceneSection = {
  readonly key: string;
  readonly postId: string;
  readonly postType: string;
  readonly postedAt: number;
  readonly excerpt: string;
  readonly media: readonly SceneMedia[];
};

/** Une section par publication, dans l'ordre reçu. Un média sans adresse de publication reste seul. */
export function sceneSectionsOf(items: readonly SceneMedia[]): readonly SceneSection[] {
  const postOf = ({ postId, id }: SceneMedia): string => (postId === '' ? `media:${id}` : postId);
  return [...new Set(items.map(postOf))].flatMap((key) => {
    const media = items.filter((item) => postOf(item) === key);
    const [first] = media;
    if (first === undefined) return [];
    const { postId, postType, postedAt } = first;
    return [{ key, postId, postType, postedAt, excerpt: media.find(({ excerpt }) => excerpt !== '')?.excerpt ?? '', media: media.toSorted((a, b) => (a.mediaIndex ?? 0) - (b.mediaIndex ?? 0)) }];
  });
}

/** Un repère de la poignée : la première publication d'un mois. */
export type SceneMonth = { readonly key: string; readonly label: string; readonly year: string };

export function sceneMonthsOf(sections: readonly SceneSection[], language: string): readonly SceneMonth[] {
  const month = new Intl.DateTimeFormat(language, { month: 'short', year: 'numeric' });
  const year = new Intl.DateTimeFormat(language, { year: 'numeric' });
  return sections.reduce<readonly SceneMonth[]>((months, { key, postedAt }) => {
    const said = month.format(postedAt);
    const label = said.charAt(0).toLocaleUpperCase(language) + said.slice(1);
    return months.at(-1)?.label === label ? months : [...months, { key, label, year: year.format(postedAt) }];
  }, []);
}

/** Le champ n'existe que s'il peut trouver quelque chose : une publication servie avec son texte. */
export const searchIsOffered = (sections: readonly SceneSection[]): boolean => sections.some(({ excerpt }) => excerpt !== '');

type SceneSearch = {
  readonly typed: string;
  /** Le dernier texte auquel la passerelle a répondu, et ce qu'elle a trouvé. */
  readonly answered: string;
  readonly found: readonly SceneSection[];
  /** Ce qui est déjà là sans rien chercher. */
  readonly already: readonly SceneSection[];
};

/**
 * CE QUE LA RECHERCHE MONTRE PENDANT QU'ELLE CHERCHE (`MeeshySpaceSearch`) : la réponse de la passerelle telle quelle ; pour
 * un texte voisin, ce qu'elle avait trouvé reste, car elle cherche dans tout le texte dont l'extrait n'est que le début ;
 * sinon l'extrait filtre sous le doigt ce qui est déjà là. `isSettled` : la passerelle a répondu à CE texte, donc l'absence peut se dire.
 */
export function searchScenes({ typed, answered, found, already }: SceneSearch): { readonly shown: readonly SceneSection[]; readonly isSettled: boolean } {
  if (typed.trim() === answered) return { shown: found, isSettled: true };
  if (found.length > 0 && isNeighbourSearch(typed, answered)) return { shown: found, isSettled: false };
  const needle = typed.trim().toLowerCase();
  return { shown: already.filter(({ excerpt }) => excerpt.toLowerCase().includes(needle)), isSettled: false };
}

/** Deux textes dont l'un prolonge l'autre : ce que l'un a trouvé vaut en attendant l'autre. */
function isNeighbourSearch(typed: string, answered: string): boolean {
  const [needle, served] = [typed.trim().toLowerCase(), answered.toLowerCase()];
  return needle !== '' && served !== '' && (needle.includes(served) || served.includes(needle));
}

/** L'adresse qui montre la publication entière en carte. Rien pour ce qui recopie la story d'un autre, ni pour une story que plus personne ne peut ouvrir. */
export function sceneCardOf({ postId, postType, postedAt, media }: SceneSection, now: number): string | null {
  const type = postType.toUpperCase();
  if (postId === '' || media.some(({ isCopy }) => isCopy)) return null;
  if (type === 'STORY' && isStoryExpired({ createdAt: new Date(postedAt) }, now)) return null;
  return publicationShareUrl(postId, isContentKind(type) ? type : null);
}

export const holdsCard = (text: string, url: string): boolean => text.split(/\s+/).includes(url);

/** Un toucher écrit l'adresse à la suite du message, le suivant la retire avec l'espace qui l'y attachait. */
export function toggleCard(text: string, url: string): string {
  if (!holdsCard(text, url)) return appendToComposerText(text, url);
  const parts = text.split(/(\s+)/);
  return parts.filter((part, index) => part !== url && parts[index + 1] !== url).join('').trimStart();
}
