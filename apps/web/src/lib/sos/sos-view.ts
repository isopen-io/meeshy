import type { SosPosition, SosState } from '@meeshy/shared/types/sos';

import { translateSos } from '@/lib/i18n-sos-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { localSinceText, type ClockOptions } from '@/lib/view/local-since';

import type { SosPillKind } from './sos-live';

/**
 * **CE QUE LE SOS DIT** (#14148, SEC-01 ; accusé #21115, VIE-02) — lois pures : à qui il est (le nom résolu par
 * l'hôte ; inconnu, « un proche », jamais inventé), depuis quand à l'horloge LOCALE du lecteur, « discret » (ne pas
 * l'appeler à voix haute) et « reçu en escalade » quand ils s'appliquent, la batterie et la position SEULEMENT quand
 * le serveur les a servies, les COMPTES d'accusés (jamais qui), et la phrase de la pastille. Ce module lit le
 * catalogue du SOS, que l'appelant a chargé (`useSosCatalog`).
 */

export type SosCardPosition = { readonly label: string; readonly url: string };

export type SosCard = {
  readonly title: string;
  readonly since: string;
  readonly discreet: string | null;
  readonly escalation: string | null;
  readonly battery: string | null;
  readonly position: SosCardPosition | null;
  readonly counts: string;
};

export type SosCardOptions = ClockOptions & { readonly name: string | null };

/** La carte OpenStreetMap centrée sur la position, à cinq décimales (environ un mètre). */
export function sosMapUrl(position: Pick<SosPosition, 'latitude' | 'longitude'>): string {
  const lat = position.latitude.toFixed(5);
  const lon = position.longitude.toFixed(5);
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=17/${lat}/${lon}`;
}

const percentOf = (language: InterfaceLanguage, level: number): string => new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 }).format(level / 100);

const countOf = (language: InterfaceLanguage, value: number): string => new Intl.NumberFormat(language).format(value);

function batteryText(language: InterfaceLanguage, state: SosState): string | null {
  const { battery } = state;
  if (battery === undefined) return null;
  const value = percentOf(language, battery.level);
  return battery.charging ? translateSos(language, 'sos.card.batteryCharging', { value }) : translateSos(language, 'sos.card.battery', { value });
}

export function sosCardOf(state: SosState, language: InterfaceLanguage, { name, ...clock }: SosCardOptions): SosCard {
  const { position } = state;
  return {
    title: name === null ? translateSos(language, 'sos.card.titleSomeone') : translateSos(language, 'sos.card.title', { name }),
    since: translateSos(language, 'sos.card.since', { time: localSinceText(language, state.startedAt, clock) }),
    discreet: state.discreet ? translateSos(language, 'sos.card.discreet') : null,
    escalation: state.via === 'escalation' ? translateSos(language, 'sos.card.escalation') : null,
    battery: batteryText(language, state),
    position: position === undefined ? null : { label: translateSos(language, 'sos.card.map'), url: sosMapUrl(position) },
    counts: translateSos(language, 'sos.card.counts', { seen: countOf(language, state.seenCount), coming: countOf(language, state.comingCount) }),
  };
}

/** La phrase d'une annonce de la pastille : le départ, ou la fin. */
export function sosAnnouncementText(language: InterfaceLanguage, { name, kind }: { readonly name: string | null; readonly kind: SosPillKind }): string {
  if (kind === 'ended') return name === null ? translateSos(language, 'sos.announce.endedSomeone') : translateSos(language, 'sos.announce.ended', { name });
  return name === null ? translateSos(language, 'sos.announce.startedSomeone') : translateSos(language, 'sos.announce.started', { name });
}
