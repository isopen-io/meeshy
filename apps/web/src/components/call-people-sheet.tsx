import '@/styles/kit-motion.css';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useStore } from 'zustand/react';

import type { CallButton } from '@/components/call-glass-button';
import { CallPanelFrame, type PanelBack } from '@/components/call-panel-frame';
import { PeerAvatar } from '@/components/peer-avatar';
import { flattenFriendRequests, friendRequestsQueryOptions } from '@/lib/api/friend-requests';
import { apiDeps } from '@/lib/api/deps';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { resolveViewer } from '@/lib/api/viewer';
import { callActions } from '@/lib/calls/call-actions';
import { personTint } from '@/lib/calls/call-speaker-color';
import type { DecodedPerson } from '@/lib/calls/call-decode';
import { invitableFriends, personOf } from '@/lib/calls/call-people';
import type { CallMember } from '@/lib/calls/call-store';
import { friendsOf } from '@/lib/conversation-new/candidates';
import { initialsOf } from '@/lib/view/conversation';
import { useExhaustPages } from '@/lib/view/use-exhaust-pages';
import { translateCallControls as t } from '@/lib/i18n-call-controls-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * **LES PARTICIPANTS D'UN APPEL, ET QUI Y AJOUTER** (#8433, #8438, #8550) —
 * ouvert par « Ajouter » de la rangée de l'appel, en FEUILLE qui monte du bas
 * de l'écran, par-dessus les rangées qui restent sous elle (G3.5, loi 14 : seules
 * les options Réagir, Enregistrer et Journal vivent dans la pilule) ; elle repart
 * par où elle est venue, et « Réduire les animations » la remplace par un fondu.
 * Sa liste défile à la verticale, bornée. En haut, « Dans l'appel » : moi, puis chaque
 * participant — une personne invitée y apparaît AUSSITÔT, « Sonne… » —, et,
 * pour qui modère, le menu de chacun (remis par l'écran : `renderModeration`).
 * En dessous, « Ajouter des personnes » : mes contacts acceptés qui ne sont pas
 * déjà là, depuis le cache persisté des amitiés (aucune attente quand un écran
 * les a déjà chargées), avec une recherche. « Inviter » part aussitôt ; un
 * refus défait la sonnerie et le dit (`engine-controls.ts`).
 *
 * Chunk à part (`budgets.json` › `call_people_sheet`), chargé au premier
 * « Ajouter » : il n'importe RIEN de `call_overlay`.
 */

type SheetProps = {
  readonly id: string;
  readonly closeGlyph: ReactNode;
  readonly language: InterfaceLanguage;
  readonly members: readonly CallMember[];
  readonly onClose: () => void;
  readonly Button: typeof CallButton;
  readonly renderModeration: (member: CallMember) => ReactNode;
  readonly invite?: (person: DecodedPerson) => void;
  readonly back?: PanelBack | undefined;
};

/** La personne qui sonne : le pouls du kit derrière son visage, arrêté sous mouvement réduit par `--motion-pulse-play`. */
const RINGING_HALO = {
  background: 'var(--color-media-fill)',
  animation: 'kit-motion-pulse var(--motion-pulse-duration) var(--motion-pulse) infinite',
  animationPlayState: 'var(--motion-pulse-play)',
} as const;

/**
 * **UN SEUL VISAGE** (#12571) — le composant central d'avatar, jamais une
 * `<img>` écrite ici : il résout la clé de stockage, rend les initiales si la
 * photo échoue, et ne monte pas deux visages pour une même personne.
 */
function Face({ id, tintOf = id, name, avatar, ringing = false }: { readonly id: string | undefined; readonly tintOf?: string | null | undefined; readonly name: string; readonly avatar: string | null; readonly ringing?: boolean }) {
  return (
    <span aria-hidden className="relative grid shrink-0 place-items-center">
      {ringing ? <span className="absolute inset-0 rounded-full" style={RINGING_HALO} data-call-ringing-halo="" /> : null}
      <PeerAvatar
        presenceKey={id}
        ringRef={null}
        initials={initialsOf(name)}
        color={personTint(tintOf, name)}
        size={40}
        {...(avatar === null || avatar === '' ? {} : { src: avatar })}
      />
    </span>
  );
}

const ROW = 'flex min-h-14 items-center gap-3 px-2';

function useInvitable(query: string, members: readonly CallMember[]) {
  const session = useStore(sessionStore, (state) => state.session);
  const enabled = apiDeps.source === 'fixtures' || session.status === 'authenticated';
  const viewerId = resolveViewer({ source: apiDeps.source, session }).id ?? null;
  const accepted = useInfiniteQuery({ ...friendRequestsQueryOptions(apiDeps, 'accepted'), enabled }, appQueryClient);
  useExhaustPages(accepted, enabled);
  const friends = useMemo(() => friendsOf({ accepted: flattenFriendRequests(accepted.data), viewerId }), [accepted.data, viewerId]);
  const inCall = members.map((member) => member.userId);
  return { loading: accepted.data === undefined && accepted.isPending, all: friends.filter((f) => !inCall.includes(f.id)), shown: invitableFriends({ friends, inCall, query }) };
}

function PeopleList({ id, closeGlyph, language, members, onClose, Button, renderModeration, invite = callActions.invite, back }: SheetProps) {
  const [query, setQuery] = useState('');
  const panel = useRef<HTMLDivElement>(null);
  const { loading, all, shown } = useInvitable(query, members);
  const session = useStore(sessionStore, (state) => state.session);
  const me = resolveViewer({ source: apiDeps.source, session });
  const empty = loading ? t(language, 'callControls.people.loading') : all.length === 0 ? t(language, 'callControls.people.empty') : t(language, 'callControls.people.none');

  return (
    <CallPanelFrame id={id} title={t(language, 'callControls.people.title')} closeLabel={t(language, 'callControls.close')} closeGlyph={closeGlyph} onClose={onClose} Button={Button} back={back} data={{ 'data-call-people-sheet': '' }}>
      <div ref={panel} className="flex max-h-[min(45vh,24rem)] min-h-0 flex-col gap-2 overflow-y-auto overscroll-contain">
        <section aria-labelledby={`${id}-in`} className="flex flex-col">
          <h3 id={`${id}-in`} className="px-2 text-mini font-semibold" style={{ color: 'var(--color-on-media-3)' }}>
            {t(language, 'callControls.people.inCall')}
          </h3>
          <ul className="flex flex-col" data-call-people-in="">
            <li className={ROW}>
              <Face id={undefined} tintOf={me.id} name={me.displayName} avatar={me.avatar ?? null} />
              <span className="text-body font-semibold">{t(language, 'callControls.people.you')}</span>
            </li>
            {members.map((member) => {
              const ringing = member.link === 'ringing';
              return (
                <li key={member.userId} className={ROW} data-call-person={member.userId} {...(ringing ? { 'data-call-person-ringing': '' } : {})}>
                  <Face id={member.userId} name={member.name} avatar={member.avatar} ringing={ringing} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-body font-semibold">{member.name}</span>
                    {ringing ? <span className="text-mini" style={{ color: 'var(--color-on-media-3)' }}>{t(language, 'callControls.ringing')}</span> : null}
                  </span>
                  {renderModeration(member)}
                </li>
              );
            })}
          </ul>
        </section>
        <section aria-labelledby={`${id}-add`} className="flex flex-col gap-1">
          <h3 id={`${id}-add`} className="px-2 text-mini font-semibold" style={{ color: 'var(--color-on-media-3)' }}>
            {t(language, 'callControls.people.add')}
          </h3>
          <input
            type="search"
            value={query}
            onInput={(event) => setQuery((event.target as HTMLInputElement).value)}
            onChange={() => undefined}
            aria-label={t(language, 'callControls.people.search')}
            placeholder={t(language, 'callControls.people.search')}
            className="mx-1 min-h-11 rounded-full border-0 px-4 text-body text-on-media placeholder:text-on-media-3 focus-visible:outline-2 focus-visible:outline-on-media"
            style={{ background: 'var(--color-media-fill)' }}
            data-call-people-search=""
          />
          {shown.length === 0 ? (
            <p className="px-2 py-3 text-mini" role="status" style={{ color: 'var(--color-on-media-3)' }} data-call-people-empty="">
              {empty}
            </p>
          ) : (
            <ul className="flex flex-col" data-call-people-add="">
              {shown.map((friend) => {
                const person = personOf(friend);
                return (
                  <li key={friend.id} className={ROW} data-call-invitable={friend.id}>
                    <Face id={friend.id} name={person.name} avatar={person.avatar} />
                    <span className="min-w-0 flex-1 truncate text-body font-semibold">{person.name}</span>
                    <button
                      type="button"
                      aria-label={t(language, 'callControls.people.inviteNamed', { name: person.name })}
                      onClick={() => {
                        invite(person);
                        panel.current?.querySelector<HTMLElement>('[data-call-people-search]')?.focus();
                      }}
                      className="min-h-11 shrink-0 rounded-full px-4 text-mini font-semibold transition-transform active:scale-95 motion-reduce:transition-none"
                      style={{ background: 'var(--color-on-media)', color: 'var(--ios-indigo-950)' }}
                      data-call-invite={friend.id}
                    >
                      {t(language, 'callControls.people.invite')}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </CallPanelFrame>
  );
}

/** La durée de la sortie de la feuille (`call-motion.css`, `[data-call-sheet][data-leaving]`). */
const SHEET_EXIT_MS = 180;

/**
 * **LA FEUILLE DES PERSONNES** (G3.5) — l'hôte de la liste : un voile qui ferme au
 * toucher, et la feuille qui monte du bas. Échap, ✕ et le voile passent par le
 * MÊME chemin : la feuille repart, puis `onClose` rend le menu.
 */
export function CallPeopleSheet(props: SheetProps) {
  const [leaving, setLeaving] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current !== null && clearTimeout(timer.current)), []);
  const close = () => {
    if (timer.current !== null) return;
    setLeaving(true);
    timer.current = setTimeout(props.onClose, SHEET_EXIT_MS);
  };
  return (
    <div className="fixed inset-0 z-[220] flex items-end justify-center sm:items-center" data-call-sheet="" {...(leaving ? { 'data-leaving': '' } : {})}>
      <button type="button" aria-label={t(props.language, 'callControls.close')} tabIndex={-1} onClick={close} className="absolute inset-0" style={{ background: 'var(--color-scrim)' }} data-call-sheet-scrim="" />
      <div role="dialog" aria-modal="true" aria-label={t(props.language, 'callControls.people.title')} className="relative flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-t-card p-1.5 pb-safe sm:rounded-card" style={{ background: 'var(--ios-indigo-950)', color: 'var(--color-on-media)' }} data-call-sheet-panel="" data-call-people-host="">
        <PeopleList {...props} back={undefined} onClose={close} />
      </div>
    </div>
  );
}
