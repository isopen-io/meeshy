import '@/styles/kit-motion.css';
import '@/styles/conversation-new.css';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useStore } from 'zustand/react';

import type { CreationEncryptionMode } from '@meeshy/shared/utils/conversation-creation-encryption';
import { CreationEncryptionPicker } from '@/components/creation-encryption-picker';
import { Glyph } from '@/components/glyph';
import { MeeshyStateBlock } from '@/components/kit/meeshy-state-block';
import { MeeshyToggleRow } from '@/components/kit/meeshy-toggle-row';
import { SETTINGS_GLYPHS } from '@/components/glyphs-settings';
import { InfoHintButton, InfoHintText, useInfoHint } from '@/components/info-hint';
import { YieldingBlock, useHostStays } from '@/components/yielding-block';
import { unwrap } from '@/lib/api/client';
import { createDirectConversation, createGroupConversation, relistConversations } from '@/lib/api/conversations';
import { apiDeps } from '@/lib/api/deps';
import { flattenFriendRequests, friendRequestsQueryOptions, type PersonSummary } from '@/lib/api/friend-requests';
import { appQueryClient } from '@/lib/api/query-client';
import { blockedIdsOf, lazyBlockedUsersQueryOptions } from '@/lib/api/blocked-peers';
import { sessionStore } from '@/lib/api/session';
import { searchUsers } from '@/lib/api/users-search';
import { resolveViewer } from '@/lib/api/viewer';
import { candidatesFor, friendsOf } from '@/lib/conversation-new/candidates';
import { CREATION_FAILED, creationOutcomeOf } from '@/lib/conversation-new/creation';
import { chosenCreationMode, webCreationEncryptionOffer } from '@/lib/conversation-new/encryption';
import {
  EMPTY_GROUP_DRAFT,
  GROUP_CREATION_FAILED,
  GROUP_REFUSAL,
  groupOutcomeOf,
  validateGroupDraft,
  type GroupDraft,
  type GroupField,
} from '@/lib/conversation-new/group';
import { useOnline } from '@/lib/net/online';
import { useServedGlobalRole } from '@/lib/view/use-admin-access';
import { creationRefusalText } from '@/lib/view/end-to-end-peer-without-device';
import { coldStateOf, type ColdState } from '@/lib/view/cold-state';
import { useFlip } from '@/lib/use-flip';
import { INFORM_FADE, layerMotion } from '@/lib/view/layer-presence';
import { REORDER_FLIP_DURATION_MS, REORDER_FLIP_EASING } from '@/lib/view/list-reorder-flip';
import { useExhaustPages } from '@/lib/view/use-exhaust-pages';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { GroupComposer, GroupCreateButton } from '@/routes/conversation-new-group';
import { FriendsSkeleton, PersonRow } from '@/routes/conversation-new-person';
import { Link, href, navigate } from '@/routes/route-table';

/**
 * **NOUVELLE CONVERSATION** (#5652, bloc D ; #6705 ; groupes #6706) — la
 * tranche de `NewConversationView` (`NewConversationView.swift`) : les AMIS
 * d'abord, puis chercher au-delà (`GET /directory/people`, § 3.4), et créer —
 * un DIRECT en un tap, ou un GROUPE en choisissant plusieurs personnes.
 *
 * **UNE ADRESSE, DEUX MODES.** Le choix des personnes est le MÊME travail dans
 * les deux cas : mêmes amis, même cache, même recherche, mêmes rangées. Seul
 * change ce qu'un tap PRODUIT — ouvrir un direct, ou cocher quelqu'un. Deux
 * écrans auraient dupliqué la liste, son cache et ses quatre états pour une
 * différence d'un geste.
 *
 * LES AMIS D'ABORD (#6705, directive porteur 2026-09-15 : « que ça charge ses
 * amis en premier en cache local »). Le panier des amitiés acceptées vit dans le
 * cache PERSISTÉ de TanStack Query (`api/query-client.ts`, restauré avant le
 * premier rendu) : l'écran peint les amis dès l'ouverture, sans frappe, et sans
 * aucune attente dès qu'un écran les a déjà chargés — la revalidation les
 * remplace en arrière-plan. La frappe les filtre localement, instantanément ; la
 * recherche globale ne vient qu'EN PLUS, dès deux caractères, et n'ajoute que ce
 * que les amis ne contiennent pas (`lib/conversation-new/candidates.ts`). Le
 * lecteur n'y figure jamais : la passerelle refuse un direct avec soi-même, et
 * rend **422** sur un groupe dont la liste le contient.
 *
 * ÉTATS DESSINÉS, jamais un écran blanc (revue #5652) : l'attente des amis
 * (seulement sur cache vide), leur échec ; puis, pendant une recherche, son
 * attente, son échec (`role="alert"` + « Réessayer », la même forme que
 * `ListError` de la Lentille), le vide motivé et l'échec de la création. Une
 * recherche en erreur rendait autrefois `results.data === undefined`, donc un
 * écran BLANC qui ressemble à « personne ne correspond » — la leçon « erreur
 * avalée en VIDE = vide légitime » du dépôt.
 *
 * LA RECHERCHE EST AMORTIE (`SEARCH_DEBOUNCE_MS`) — la porte de la passerelle
 * est bornée à 30 recherches par minute et par appelant
 * (`routes/directory/people.ts`, `parAppelant`) plus un budget quotidien
 * (`SEARCH_BUDGET_EXCEEDED`) : une requête PAR FRAPPE épuisait ce budget en
 * une phrase tapée, et faisait clignoter la liste à chaque lettre. Le filtre des
 * amis, lui, ne coûte rien : il suit chaque frappe.
 *
 * LE CHIFFREMENT SE CHOISIT ICI, ET SEULEMENT ICI (décision du 2026-11-01) :
 * au-dessus des personnes, puisqu'un tap en direct crée aussitôt. L'offre vient
 * de la loi partagée, jugée sur le rôle SERVI (`useServedGlobalRole`, jamais
 * deviné) ; le mode qui part est toujours un mode offert et disponible
 * (`chosenCreationMode`). Changer de mode (direct ↔ groupe) garde le choix.
 *
 * LA FEUILLE ALLÉGÉE (#14646, directive porteur du 2026-11-02), alignée sur
 * `NewConversationView.swift` : elle se ferme par (X) et garde son titre ;
 * la recherche, puis l'interrupteur « Nouveau groupe » (plus de sélecteur
 * Direct/Groupe), le nom du groupe, les personnes. Aucune description à la
 * création — elle se règle dans la fiche du groupe ; le chiffrement reste
 * replié. Un groupe se crée aussi avec soi pour seul membre, son nom suffit.
 */

/** Le temps qu'une frappe se pose — jamais une requête par caractère. */
const SEARCH_DEBOUNCE_MS = 250;

/** Le minimum que la passerelle accepte (`q` `minLength: 2`) — sous ce seuil
 * elle rend 400, donc on ne l'appelle pas du tout. */
const MIN_QUERY_LENGTH = 2;

type Mode = 'direct' | 'group';

export default function ConversationNewScreen() {
  const [mode, setMode] = useState<Mode>('direct');
  const [query, setQuery] = useState('');
  const searchField = useRef<HTMLInputElement | null>(null);
  const list = useRef<HTMLDivElement | null>(null);
  const stays = useHostStays();
  const groupFormId = useId();
  const clearQuery = () => {
    setQuery('');
    searchField.current?.focus();
  };
  const [debounced, setDebounced] = useState('');
  const [creationFailure, setCreationFailure] = useState<string | null>(null);
  const [draft, setDraft] = useState<GroupDraft>(EMPTY_GROUP_DRAFT);
  const [groupField, setGroupField] = useState<GroupField | null>(null);
  const [groupMessage, setGroupMessage] = useState<string | null>(null);
  const [focused, setFocused] = useState<'title' | null>(null);
  const [pickedEncryption, setPickedEncryption] = useState<CreationEncryptionMode | null>(null);
  const platformRole = useServedGlobalRole();
  const queryClient = useQueryClient();
  const online = useOnline();
  const session = useStore(sessionStore, (state) => state.session);
  const enabled = apiDeps.source === 'fixtures' || session.status === 'authenticated';
  const viewerId = resolveViewer({ source: apiDeps.source, session }).id ?? null;
  const trimmed = debounced.trim();
  const searching = trimmed.length >= MIN_QUERY_LENGTH;
  const typedEnough = query.trim().length >= MIN_QUERY_LENGTH;

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query]);

  const accepted = useInfiniteQuery({ ...friendRequestsQueryOptions(apiDeps, 'accepted'), enabled }, appQueryClient);
  useExhaustPages(accepted, enabled);
  const blockedPeople = useInfiniteQuery({ ...lazyBlockedUsersQueryOptions(apiDeps), enabled }, appQueryClient);
  const blockedIds = useMemo(() => blockedIdsOf(blockedPeople.data), [blockedPeople.data]);
  const friends = useMemo(
    () => friendsOf({ accepted: flattenFriendRequests(accepted.data), viewerId }),
    [accepted.data, viewerId],
  );

  const results = useQuery({
    queryKey: ['users', 'search', trimmed],
    queryFn: async () => unwrap(await searchUsers(apiDeps, trimmed)),
    enabled: searching,
  });

  const encryptionOffer = useMemo(() => webCreationEncryptionOffer({ platformRole, conversationType: mode }), [platformRole, mode]);
  const encryptionMode = chosenCreationMode(encryptionOffer, pickedEncryption);

  const view = candidatesFor({ friends, query, searchResults: searching ? results.data : undefined, viewerId });

  /**
   * LES PERSONNES CHOISIES, RÉSOLUES — le brouillon ne porte que des
   * identifiants (c'est ce qui part sur le fil) ; les pastilles ont besoin d'un
   * nom. On les retrouve dans ce qui est DÉJÀ chargé, amis puis résultats : une
   * personne choisie vient forcément de l'une des deux listes.
   */
  const chosen = useMemo(() => {
    const connus = new Map<string, PersonSummary>();
    for (const person of [...friends, ...(results.data ?? [])]) connus.set(person.id, person);
    return draft.participantIds.flatMap((id) => {
      const person = connus.get(id);
      return person === undefined ? [] : [person];
    });
  }, [draft.participantIds, friends, results.data]);

  const create = useMutation({
    mutationFn: (params: { readonly participantId: string; readonly encryptionMode: CreationEncryptionMode }) =>
      createDirectConversation(apiDeps, params.participantId, { encryptionMode: params.encryptionMode }),
    onSuccess: (result, variables) => {
      /* UN ÉCHEC SE VOIT (revue #5652) — sans cette lecture, un tap sur un
         contact ne faisait RIEN du tout, ni navigation ni message. Un contrôle
         sans effet est le défaut que la loi 4 du dépôt interdit. */
      const outcome = creationOutcomeOf({ result, online });
      if (outcome.kind === 'participant-without-device') {
        const person = [...friends, ...(results.data ?? [])].find((candidate) => candidate.id === variables.participantId);
        void creationRefusalText(currentInterfaceLanguage(), person?.displayName ?? person?.username ?? null).then(setCreationFailure, () => setCreationFailure(CREATION_FAILED));
        return;
      }
      if (outcome.kind === 'failure') {
        setCreationFailure(outcome.message);
        return;
      }
      setCreationFailure(null);
      relistConversations(queryClient);
      navigate(href('thread', { conversation: outcome.conversationId }), true);
    },
    onError: () => {
      setCreationFailure(CREATION_FAILED);
    },
  });

  const createGroup = useMutation({
    mutationFn: (body: {
      readonly title: string;
      readonly description?: string;
      readonly participantIds: readonly string[];
      readonly encryptionMode: CreationEncryptionMode;
    }) => createGroupConversation(apiDeps, body),
    onSuccess: (result) => {
      const outcome = groupOutcomeOf({ result, online });
      if (outcome.kind === 'open') {
        setGroupField(null);
        setGroupMessage(null);
        relistConversations(queryClient);
        navigate(href('thread', { conversation: outcome.conversationId }), true);
        return;
      }
      if (outcome.kind === 'invalid') {
        setGroupField(outcome.field);
        setGroupMessage(outcome.message);
        return;
      }
      setGroupField(null);
      setGroupMessage(outcome.message);
    },
    onError: () => {
      setGroupField(null);
      setGroupMessage(GROUP_CREATION_FAILED);
    },
  });

  const openingId = create.isPending ? create.variables?.participantId : undefined;

  /** UN TAP NE FAIT PAS LA MÊME CHOSE DANS LES DEUX MODES — ouvrir, ou cocher. */
  const pick = (participantId: string) => {
    if (mode === 'direct') {
      create.mutate({ participantId, encryptionMode });
      return;
    }
    setDraft((current) => ({
      ...current,
      participantIds: current.participantIds.includes(participantId)
        ? current.participantIds.filter((id) => id !== participantId)
        : [...current.participantIds, participantId],
    }));
    if (groupField === 'participants') {
      setGroupField(null);
      setGroupMessage(null);
    }
  };

  const unpick = (participantId: string) => {
    setDraft((current) => ({ ...current, participantIds: current.participantIds.filter((id) => id !== participantId) }));
    if (groupField === 'participants') {
      setGroupField(null);
      setGroupMessage(null);
    }
  };

  const editTitle = (value: string) => {
    setDraft((current) => ({ ...current, title: value }));
    if (groupField === 'title') {
      setGroupField(null);
      setGroupMessage(null);
    }
  };

  const submitGroup = () => {
    if (createGroup.isPending || !online) return;
    const validated = validateGroupDraft(draft, viewerId);
    if (!validated.ok) {
      setGroupField(validated.field);
      setGroupMessage(GROUP_REFUSAL[validated.field]);
      return;
    }
    setGroupField(null);
    setGroupMessage(null);
    createGroup.mutate({ ...validated.body, encryptionMode });
  };

  /** Basculer l'interrupteur n'efface RIEN : le rallumer retrouve ce qui était
   * choisi. Seul le refus affiché disparaît — il parlait de l'autre geste. */
  useFlip(list, { key: `${mode} ${creationFailure !== null}`, duration: REORDER_FLIP_DURATION_MS, easing: REORDER_FLIP_EASING });
  const switchMode = (next: Mode) => {
    setMode(next);
    setCreationFailure(null);
    setGroupField(null);
    setGroupMessage(null);
  };

  return (
    <div className="flex h-dvh flex-col overflow-hidden pt-safe">
      <header className="flex shrink-0 items-center gap-3 px-4 pt-3 pb-2">
        <Link
          to="list"
          data-new-close
          aria-label={translate(currentInterfaceLanguage(), 'common.close')}
          className="grid size-11 shrink-0 place-items-center rounded-full"
          style={{ color: 'var(--color-ios-ink)', backgroundColor: 'var(--color-ios-card)' }}
        >
          <Glyph name="x" size={18} />
        </Link>
        <h1 className="flex-1 truncate text-center text-title font-bold" style={{ color: 'var(--color-ios-ink)' }}>
          {translate(currentInterfaceLanguage(), 'newConversation.title.direct')}
        </h1>
        {mode === 'group' ? (
          <GroupCreateButton formId={groupFormId} busy={createGroup.isPending} online={online} ready={draft.title.trim() !== ''} />
        ) : (
          <span aria-hidden="true" className="size-11 shrink-0" />
        )}
      </header>

      <div className="shrink-0 px-4 pb-2">
        <div className="flex items-center gap-2 rounded-[14px] px-4" style={{ minHeight: 44, backgroundColor: 'var(--color-ios-card)' }}>
          <Glyph name="magnifyingGlass" size={18} style={{ color: 'var(--color-ios-ink-3)' }} />
          <input
            ref={searchField}
            type="search"
            value={query}
            onInput={(e) => setQuery(e.currentTarget.value)}
            placeholder={translate(currentInterfaceLanguage(), 'newConversation.search.placeholder')}
            aria-label={translate(currentInterfaceLanguage(), 'newConversation.search.label')}
            className="w-full bg-transparent py-2 text-body outline-none [&::-webkit-search-cancel-button]:appearance-none"
            style={{ color: 'var(--color-ios-ink)' }}
          />
          {query === '' ? null : (
            <button
              type="button"
              data-new-search-clear
              onClick={clearQuery}
              aria-label={translate(currentInterfaceLanguage(), 'list.search.clear')}
              className="-me-3 grid size-11 shrink-0 place-items-center rounded-full"
              style={{ color: 'var(--color-ios-ink-3)' }}
            >
              <Glyph name="x" size={14} />
            </button>
          )}
        </div>
      </div>

      <GroupToggle
        on={mode === 'group'}
        solo={draft.participantIds.length === 0}
        locked={mode === 'group' && draft.participantIds.length > 1}
        onToggle={() => switchMode(mode === 'group' ? 'direct' : 'group')}
      />

      {mode === 'group' ? (
        <YieldingBlock stays={stays} className="shrink-0 pb-2">
          <GroupComposer
            formId={groupFormId}
            draft={draft}
            chosen={chosen}
            online={online}
            refusedField={groupField}
            refusalMessage={groupMessage}
            focused={focused}
            onEditTitle={editTitle}
            onFocus={setFocused}
            onRemove={unpick}
            onSubmit={submitGroup}
          />
        </YieldingBlock>
      ) : null}

      {creationFailure === null ? null : (
        <YieldingBlock stays={stays} data-new-failure="" className="shrink-0 px-4 pb-2 text-caption">
          <p role="alert" {...layerMotion(false, { ...INFORM_FADE, color: 'var(--color-error)' })}>
            {creationFailure}
          </p>
        </YieldingBlock>
      )}

      <div ref={list} data-new-list className="flex-1 overflow-y-auto pb-safe">
        <CreationEncryptionPicker offer={encryptionOffer} selected={encryptionMode} onSelect={setPickedEncryption} />

        <FriendsSection
          state={coldStateOf(accepted)}
          friends={view.friends}
          hasAnyFriend={friends.length > 0}
          filtering={query.trim() !== ''}
          typedEnough={typedEnough}
          disabled={mode === 'direct' && create.isPending}
          openingId={openingId}
          blockedIds={blockedIds}
          selection={mode === 'group' ? draft.participantIds : null}
          onPick={pick}
          onRetry={() => void accepted.refetch()}
          retrying={accepted.isFetching}
        />
        {searching ? (
          <OthersSection
            isError={results.isError}
            isPending={results.isPending}
            others={view.others}
            friendsShown={view.friends.length}
            term={trimmed}
            online={online}
            disabled={mode === 'direct' && create.isPending}
            openingId={openingId}
            blockedIds={blockedIds}
            selection={mode === 'group' ? draft.participantIds : null}
            onPick={pick}
            onRetry={() => void results.refetch()}
            retrying={results.isFetching}
          />
        ) : null}
      </div>
    </div>
  );
}

/**
 * L'INTERRUPTEUR « NOUVEAU GROUPE » (#14646) — `groupToggleRow` de
 * `NewConversationView.swift` : allumé, un tap coche au lieu d'ouvrir. Un
 * `switch` plutôt que deux onglets : on ne change pas de panneau, on change ce
 * qu'un tap PRODUIT. Personne choisie, il dit qu'un groupe se crée seul.
 */
function GroupToggle({
  on,
  solo,
  locked,
  onToggle,
}: {
  readonly on: boolean;
  readonly solo: boolean;
  readonly locked: boolean;
  readonly onToggle: () => void;
}) {
  const info = useInfoHint();
  const language = currentInterfaceLanguage();
  const hint = {
    text: translate(language, 'newConversation.group.chosen.hint'),
    label: translate(language, 'newConversation.group.chosen.question'),
    glyph: SETTINGS_GLYPHS.info,
  };
  const noted = on && solo;
  return (
    <div className="mb-2 shrink-0">
      <div className="mx-4 flex items-center gap-1">
        <MeeshyToggleRow
          title={translate(language, 'newConversation.title.group')}
          accessory={{ type: 'toggle', isOn: on }}
          tone="theme"
          leading={<Glyph name="users" size={16} />}
          data={{ 'data-new-group-toggle': '' }}
          disabled={locked}
          describedBy={noted ? info.id : undefined}
          onAction={onToggle}
          className="min-w-0 flex-1 rounded-[14px]"
        />
        {noted ? <InfoHintButton hint={hint} state={info} /> : null}
      </div>
      {noted ? <InfoHintText hint={hint} state={info} className="px-4" /> : null}
    </div>
  );
}

function FriendsSection(props: {
  readonly state: ColdState;
  readonly friends: readonly PersonSummary[];
  readonly hasAnyFriend: boolean;
  readonly filtering: boolean;
  readonly typedEnough: boolean;
  readonly disabled: boolean;
  readonly openingId: string | undefined;
  readonly blockedIds: ReadonlySet<string> | undefined;
  readonly selection: readonly string[] | null;
  readonly onPick: (participantId: string) => void;
  readonly onRetry: () => void;
  readonly retrying: boolean;
}) {
  /* LE SQUELETTE N'EXISTE QUE SUR CACHE VIDE — `coldStateOf` rend `ready` dès
     que le cache persisté porte le panier, même périmé : aucune attente n'est
     peinte devant des amis déjà connus. */
  if (props.state === 'loading') {
    return <FriendsSkeleton />;
  }
  if (props.state === 'offline' || props.state === 'error') {
    return <NewConversationUnavailable list="friends" online={props.state === 'error'} onRetry={props.onRetry} isPending={props.retrying} />;
  }
  if (!props.hasAnyFriend) {
    return props.filtering ? null : (
      <p className="px-4 py-6 text-center text-title" style={{ color: 'var(--color-ios-ink-2)' }}>
        {translate(currentInterfaceLanguage(), 'newConversation.friends.none')}
      </p>
    );
  }
  if (props.friends.length === 0) {
    return props.typedEnough ? null : (
      <p className="px-4 py-4 text-center text-body" style={{ color: 'var(--color-ios-ink-2)' }}>
        {translate(currentInterfaceLanguage(), 'newConversation.friends.noMatch')}
      </p>
    );
  }
  return (
    <section aria-labelledby="nouvelle-conversation-amis">
      <h2 id="nouvelle-conversation-amis" className="px-4 pt-3 pb-1 text-caption font-semibold" style={{ color: 'var(--color-ios-ink-3)' }}>
        {translate(currentInterfaceLanguage(), 'newConversation.friends.heading')}
      </h2>
      <ul>
        {props.friends.map((person) => (
          <PersonRow
            key={person.id}
            person={person}
            disabled={props.disabled}
            opening={props.openingId === person.id}
            blocked={props.blockedIds?.has(person.id) === true}
            {...(props.selection === null ? {} : { selected: props.selection.includes(person.id) })}
            onPick={props.onPick}
          />
        ))}
      </ul>
    </section>
  );
}

function OthersSection(props: {
  readonly isError: boolean;
  readonly isPending: boolean;
  readonly others: readonly PersonSummary[];
  readonly friendsShown: number;
  readonly term: string;
  readonly online: boolean;
  readonly disabled: boolean;
  readonly openingId: string | undefined;
  readonly blockedIds: ReadonlySet<string> | undefined;
  readonly selection: readonly string[] | null;
  readonly onPick: (participantId: string) => void;
  readonly onRetry: () => void;
  readonly retrying: boolean;
}) {
  return (
    <section aria-labelledby="nouvelle-conversation-autres">
      <h2 id="nouvelle-conversation-autres" className="px-4 pt-3 pb-1 text-caption font-semibold" style={{ color: 'var(--color-ios-ink-3)' }}>
        {translate(currentInterfaceLanguage(), 'newConversation.others.heading')}
      </h2>
      <ul>
        {props.isError ? (
          <NewConversationUnavailable list="search" online={props.online} onRetry={props.onRetry} isPending={props.retrying} />
        ) : props.isPending ? (
          /*
            LE TEMPS DE LA RECHERCHE EST UN ÉTAT (revue #5652) — la politique de
            reprise du dépôt (`shouldRetry`, `api/query-client.ts`) retente DEUX
            fois un échec non-refus, avec un délai qui double : ~10 s MESURÉES
            entre la frappe et l'alerte quand la passerelle ne répond pas. Un
            texte, pas un spinner : une recherche neuve n'a pas de cache.
          */
          <li aria-live="polite" className="px-4 py-6 text-center text-title" style={{ color: 'var(--color-ios-ink-3)' }}>
            {translate(currentInterfaceLanguage(), 'newConversation.search.pending')}
          </li>
        ) : props.others.length === 0 ? (
          props.friendsShown === 0 ? (
            <li className="px-4 py-6 text-center text-title" style={{ color: 'var(--color-ios-ink-2)' }}>
              {translate(currentInterfaceLanguage(), 'newConversation.search.noMatch', { term: props.term })}
            </li>
          ) : null
        ) : (
          props.others.map((person) => (
            <PersonRow
              key={person.id}
              person={person}
              disabled={props.disabled}
              opening={props.openingId === person.id}
              blocked={props.blockedIds?.has(person.id) === true}
              {...(props.selection === null ? {} : { selected: props.selection.includes(person.id) })}
              onPick={props.onPick}
            />
          ))
        )}
      </ul>
    </section>
  );
}

const UNAVAILABLE_COPY = {
  friends: {
    online: ['newConversation.friends.unavailable', 'newConversation.friends.error.body'],
    offline: ['common.offline', 'newConversation.friends.offline.body'],
  },
  search: {
    online: ['newConversation.search.unavailable', 'newConversation.search.error.body'],
    offline: ['common.offline', 'newConversation.search.offline.body'],
  },
} as const;

/**
 * UNE LISTE DE LA NOUVELLE CONVERSATION N'A PAS PU ÊTRE LUE (#25761) — le bloc
 * d'état du kit, sa silhouette réduite au glyphe (il vit DANS une section, sous
 * son titre). Les amis hors ligne n'offrent pas de reprise (le retour du réseau
 * relit le panier) ; la recherche l'offre toujours. « Réessayer » est occupé
 * pendant l'essai.
 */
export function NewConversationUnavailable(props: { readonly list: 'friends' | 'search'; readonly online: boolean; readonly onRetry: () => void; readonly isPending: boolean }) {
  const language = currentInterfaceLanguage();
  const [title, body] = UNAVAILABLE_COPY[props.list][props.online ? 'online' : 'offline'];
  const retries = props.list === 'search' || props.online;
  const Host = props.list === 'search' ? 'li' : 'div';
  return (
    <Host className="px-6 py-6">
      <MeeshyStateBlock
        kind={props.online ? 'error' : 'offline'}
        title={translate(language, title)}
        message={translate(language, body)}
        art="glyph"
        primary={retries ? { title: translate(language, 'common.retry'), perform: props.onRetry, isPending: props.isPending } : undefined}
      />
    </Host>
  );
}
