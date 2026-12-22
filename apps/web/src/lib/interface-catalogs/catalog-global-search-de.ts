import type { GlobalSearchCatalog } from '../i18n-global-search-catalog';

/** LA RECHERCHE GÉNÉRALE, ALLEMAND (#14619, #14620). */
const de = {
  'section.messages': 'Nachrichten',
  'search.title': 'Suchen',
  'search.placeholder': 'Nachrichten, Beiträge, Personen',
  'search.label': 'Überall suchen',
  'search.clear': 'Suche löschen',
  'search.hint': 'Gib mindestens zwei Zeichen ein',
  'search.recent': 'Letzte Suchen',
  'search.recent.clear': 'Löschen',
  'search.recent.remove': 'Aus dem Verlauf entfernen',
  'search.loading': 'Suche läuft',
  'search.loadMore': 'Mehr anzeigen',
  'search.retry': 'Erneut versuchen',
  'search.error': 'Die Suche ist fehlgeschlagen',
  'search.offline': 'Offline — die Suche wird fortgesetzt, sobald du online bist',
  'tab.messages': 'Nachrichten',
  'tab.posts': 'Beiträge',
  'tab.people': 'Personen',
  'tab.communities': 'Communities',
  'messages.empty': 'Keine Nachricht gefunden',
  'posts.empty': 'Kein Beitrag gefunden',
  'people.empty': 'Niemand gefunden',
  'communities.empty': 'Keine Community gefunden',
  'type.post': 'Beitrag',
  'type.reel': 'Reel',
  'type.story': 'Story',
  'translated': 'Übersetzt',
  'message.blurred': 'Verschwommene Nachricht',
} as const satisfies GlobalSearchCatalog;

export default de;
