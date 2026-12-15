import { useEffect, useState } from 'react';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { useStore } from 'zustand/react';

import { Glyph } from '@/components/glyph';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { navigate } from '@/lib/router';
import { mapSharingHref } from '@/lib/shared-locations/map-person';
import { browserOwnLastPosition, type OwnLastPosition } from '@/lib/shared-locations/own-last-position';
import { EMPTY_ROSTER, rosterOps } from '@/lib/shared-locations/shared-location-roster';
import type { SharedLocationSharingState } from '@/lib/shared-locations/shared-location-sharing';
import { whereCaption, whereSpoken, whereStampOf } from '@/lib/shared-locations/where-stamp';
import { useCirclesCatalog } from '@/lib/use-circles-catalog';
import { useMinute } from '@/lib/view/use-minute';

import { ProfileWhereHero } from './profile-where-hero';

export type { OwnLastPosition };

/**
 * **« MA POSITION », DEPUIS MON PROFIL** (#21567, iso la rangée `positionRow` de `ProfileActionsFace.swift`) — une
 * entrée qui existe TOUJOURS, même quand je ne partage pas encore : son état en une ligne (« Partagée avec
 * personne », « Visible par 2 personnes ») et « Partager » tant que personne ne me voit. Elle ouvre la carte centrée
 * sur moi ET la feuille de partage (`/positions?share=1`). Le bloc héros, quand il se montre, ouvre la même adresse.
 *
 * **MA DERNIÈRE POSITION CONNUE, SUR MA FICHE** (#20242, iso `ProfileOwnPositionPreview`) — le bloc héros de carte de
 * ma position quand elle PART (au moins une personne la voit) et que le navigateur en connaît une sans rien demander,
 * quel que soit son âge, avec son heure. Sinon rien : jamais une carte vide, jamais une demande de permission depuis
 * une fiche. Le toucher ouvre la carte de mes proches. (Le web n'a pas de mode fantôme : la condition iOS
 * « pas fantôme » n'a rien à lire ici.)
 */
const PIN_SIZE = 18;

export function ProfileOwnPositionHero({
  language,
  name,
  sharing,
  locate = browserOwnLastPosition,
  open = navigate,
}: {
  readonly language: InterfaceLanguage;
  readonly name: string;
  /** Mon partage en cours ; `null` hors session. */
  readonly sharing: StoreApi<SharedLocationSharingState> | null;
  readonly locate?: () => Promise<OwnLastPosition | null>;
  /** Ouvre une adresse ; le routeur par défaut. */
  readonly open?: (url: string) => void;
}) {
  const ready = useCirclesCatalog(language);
  const sends = useSharingSends(sharing);
  const recipients = useSharingRecipients(sharing);
  const [known, setKnown] = useState<OwnLastPosition | null>(null);
  useMinute();
  useEffect(() => {
    if (!sends) return undefined;
    let live = true;
    void locate().then(
      (position) => {
        if (live) setKnown(position);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [sends, locate]);
  if (!ready) return null;
  const openMap = (): void => open(mapSharingHref());
  const entry = <OwnPositionEntry language={language} recipients={recipients} onOpen={openMap} />;
  if (!sends || known === null) return entry;
  const now = Date.now();
  const stamp = whereStampOf(new Date(known.at).toISOString(), now);
  const caption = whereCaption(language, stamp, now);
  return (
    <div data-own-position-hero="" className="grid gap-2">
      <ProfileWhereHero
        point={known.fix}
        precision="exact"
        radiusMeters={known.fix.accuracy ?? 0}
        title={name}
        caption={caption}
        label={`${translateCircles(language, 'positions.seeOnMap')}, ${whereSpoken(language, stamp, now)}`}
        attribution={translateCircles(language, 'positions.attribution')}
        pin={
          <span
            className="block rounded-full"
            style={{ width: PIN_SIZE, height: PIN_SIZE, backgroundColor: 'var(--color-brand)', border: '3px solid var(--color-ios-on-brand)' }}
          />
        }
        onOpen={openMap}
      />
      {entry}
    </div>
  );
}

/** Hors session : aucun partage, un magasin immobile. */
const NO_SHARING = createStore<SharedLocationSharingState>(() => ({ roster: EMPTY_ROSTER, busy: false }));

const PLURAL_KEY = { one: 'map.profile.sharedWith.one', other: 'map.profile.sharedWith.other' } as const;

export function ownPositionSubtitle(language: InterfaceLanguage, recipients: number): string {
  if (recipients === 0) return translateCircles(language, 'map.profile.notShared');
  const form = new Intl.PluralRules(language).select(recipients) === 'one' ? 'one' : 'other';
  return translateCircles(language, PLURAL_KEY[form], { count: String(recipients) });
}

function OwnPositionEntry({ language, recipients, onOpen }: { readonly language: InterfaceLanguage; readonly recipients: number; readonly onOpen: () => void }) {
  const title = translateCircles(language, 'map.profile.position');
  return (
    <button
      type="button"
      data-own-position-entry=""
      aria-label={`${title}, ${ownPositionSubtitle(language, recipients)}`}
      onClick={onOpen}
      className="btn-press flex min-h-14 w-full items-center gap-3 rounded-card px-4 py-2 text-start focus-visible:outline-2 focus-visible:outline-offset-2"
      style={{ backgroundColor: 'var(--color-panel)', border: '1px solid var(--color-border)', outlineColor: 'var(--color-brand)' }}
    >
      <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-full" style={{ backgroundColor: 'var(--color-brand-softer)', color: 'var(--color-brand)' }}>
        📍
      </span>
      <span aria-hidden="true" className="min-w-0 flex-1 truncate text-body font-semibold" style={{ color: 'var(--color-ink)' }}>
        {title}
      </span>
      {recipients === 0 ? (
        <span aria-hidden="true" className="shrink-0 text-body font-semibold" style={{ color: 'var(--color-brand)' }}>
          {translateCircles(language, 'map.profile.share')}
        </span>
      ) : (
        <>
          <span aria-hidden="true" data-own-position-viewers="" className="flex shrink-0 items-center gap-1 text-body font-semibold tabular-nums" style={{ color: 'var(--color-ink-muted)' }}>
            <Glyph name="eye" size={16} />
            {new Intl.NumberFormat(language).format(recipients)}
          </span>
          <span aria-hidden="true" className="shrink-0 rtl:-scale-x-100" style={{ color: 'var(--color-ink-muted)' }}>
            ›
          </span>
        </>
      )}
    </button>
  );
}

function useSharingRecipients(sharing: StoreApi<SharedLocationSharingState> | null): number {
  return useStore(sharing ?? NO_SHARING, (state) => rosterOps.recipients(rosterOps.pruned(state.roster, Date.now())).length);
}

function useSharingSends(sharing: StoreApi<SharedLocationSharingState> | null): boolean {
  return useStore(sharing ?? NO_SHARING, (state) => rosterOps.hasRecipients(state.roster));
}
