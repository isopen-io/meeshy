import { dedupeMapPublications } from '@meeshy/shared/types/map-publication';

import type { GeoPoint } from './slippy';
import type { MapPublication } from './publications';

export const MAP_SEARCH_MAX_LENGTH = 80;
export const MAP_SEARCH_CALM_MS = 350;
export const MAP_SEARCH_RESULT_LIMIT = 8;

export function mapSearchQuery(raw: string): string | null {
  const query = raw.trim().slice(0, MAP_SEARCH_MAX_LENGTH).trim();
  return query === '' ? null : query;
}

const folded = (text: string): string => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

type Wire = Readonly<Record<string, unknown>>;
const objectOf = (raw: unknown): Wire | null => (typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Wire) : null);
const textOf = (raw: unknown): string | null => (typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : null);

export const publicationPlaceName = (publication: Pick<MapPublication, 'post'>): string | null =>
  textOf(objectOf(objectOf(publication.post)?.location)?.name) ?? textOf(objectOf(objectOf(publication.post.metadata)?.location)?.name);

export const publicationAuthorName = (publication: Pick<MapPublication, 'post'>): string | null => textOf(publication.post.author?.displayName) ?? textOf(publication.post.author?.username);

const translatedTexts = (translations: unknown): readonly string[] =>
  Object.values(objectOf(translations) ?? {}).flatMap((entry) => textOf(objectOf(entry)?.text) ?? textOf(entry) ?? []);

const publicationFields = (publication: MapPublication): readonly string[] =>
  [
    textOf(publication.post.content),
    ...translatedTexts(publication.post.translations),
    publicationPlaceName(publication),
    publication.originCity,
    textOf(publication.post.author?.displayName),
    textOf(publication.post.author?.username),
  ].filter((field): field is string => field !== null);

const anyHolds = (fields: readonly string[], query: string): boolean => {
  const needle = folded(query);
  return fields.some((field) => folded(field).includes(needle));
};

export const matchesPublicationSearch = (publication: MapPublication, query: string): boolean => anyHolds(publicationFields(publication), query);

export const matchesPersonSearch = (person: { readonly name: string | null; readonly handle: string | undefined }, query: string): boolean =>
  anyHolds([person.name, person.handle].filter((field): field is string => field != null && field !== ''), query);

export type MapSearchPerson = { readonly id: string; readonly name: string | null; readonly handle: string | undefined; readonly avatar: string | undefined; readonly point: GeoPoint };

export type MapSearchResult =
  | { readonly kind: 'person'; readonly id: string; readonly person: MapSearchPerson }
  | { readonly kind: 'publication'; readonly id: string; readonly publication: MapPublication };

export function mapSearchResults({
  query,
  people,
  publications,
  limit = MAP_SEARCH_RESULT_LIMIT,
}: {
  readonly query: string;
  readonly people: readonly MapSearchPerson[];
  readonly publications: readonly MapPublication[];
  readonly limit?: number;
}): readonly MapSearchResult[] {
  const foundPeople = people.filter((person) => matchesPersonSearch(person, query)).map((person): MapSearchResult => ({ kind: 'person', id: person.id, person }));
  const foundPublications = dedupeMapPublications(publications)
    .filter((publication) => matchesPublicationSearch(publication, query))
    .map((publication): MapSearchResult => ({ kind: 'publication', id: publication.id, publication }));
  return [...foundPeople, ...foundPublications].slice(0, limit);
}

export const publicationSearchCaption = ({ text, publication }: { readonly text: string; readonly publication: MapPublication }): string | null =>
  textOf(text) ?? publicationPlaceName(publication) ?? publication.originCity ?? publicationAuthorName(publication);
