import '@/styles/kit-motion.css';
import '@/styles/conversation-new.css';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useStore } from 'zustand/react';

import type { CreationEncryptionMode } from '@meeshy/shared/utils/conversation-creation-encryption';
import { CreationEncryptionPicker } from '@/components/creation-encryption-picker';
import { Glyph } from '@/components/glyph';
import { SETTINGS_GLYPHS } from '@/components/glyphs-settings';
import { InfoHintButton, InfoHintText, useInfoHint } from '@/components/info-hint';
import { PeerAvatar } from '@/components/peer-avatar';
import { createDirectConversation, createGroupConversation, CONVERSATIONS_QUERY_KEY } from '@/lib/api/conversations';
import { apiDeps } from '@/lib/api/deps';
import { flattenFriendRequests, friendRequestsQueryOptions, type PersonSummary } from '@/lib/api/friend-requests';
import { appQueryClient } from '@/lib/api/query-client';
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
import { initialsOf, participantAvatarOf } from '@/lib/view/conversation';
import { useExhaustPages } from '@/lib/view/use-exhaust-pages';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { colorForName } from '@meeshy/shared/utils/conversation-colors';
import { GroupComposer, GroupCreateButton } from '@/routes/conversation-new-group';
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
  const friends = useMemo(
    () => friendsOf({ accepted: flattenFriendRequests(accepted.data), viewerId }),
    [accepted.data, viewerId],
  );

  const results = useQuery({
    queryKey: ['users', 'search', trimmed],
    queryFn: async () => {
      const result = await searchUsers(apiDeps, trimmed);
      if (!result.ok) throw new Error(result.error);
      return result.data;
    },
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
      void queryClient.invalidateQueries({ queryKey: CONVERSATIONS_QUERY_KEY });
      navigate(href('thread', { conversation: outcome.conversationId }));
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
        void queryClient.invalidateQueries({ queryKey: CONVERSATIONS_QUERY_KEY });
        navigate(href('thread', { conversation: outcome.conversationId }));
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
          <GroupCreateButton formId={groupFormId} busy={createGroup.isPending} online={online} />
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

      <GroupToggle on={mode === 'group'} solo={draft.participantIds.length === 0} onToggle={() => switchMode(mode === 'group' ? 'direct' : 'group')} />

      {creationFailure === null ? null : (
        <p role="alert" className="shrink-0 px-4 pb-2 text-caption" style={{ color: 'var(--color-error)' }}>
          {creationFailure}
        </p>
      )}

      <div className="flex-1 overflow-y-auto pb-safe">
        <CreationEncryptionPicker offer={encryptionOffer} selected={encryptionMode} onSelect={setPickedEncryption} />
        {mode === 'group' ? (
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
            onRemove={pick}
            onSubmit={submitGroup}
          />
        ) : null}

        <FriendsSection
          state={coldStateOf(accepted)}
          friends={view.friends}
          hasAnyFriend={friends.length > 0}
          filtering={query.trim() !== ''}
          typedEnough={typedEnough}
          disabled={mode === 'direct' && create.isPending}
          openingId={openingId}
          selection={mode === 'group' ? draft.participantIds : null}
          onPick={pick}
          onRetry={() => void accepted.refetch()}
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
            selection={mode === 'group' ? draft.participantIds : null}
            onPick={pick}
            onRetry={() => void results.refetch()}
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
function GroupToggle({ on, solo, onToggle }: { readonly on: boolean; readonly solo: boolean; readonly onToggle: () => void }) {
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
        <button
          type="button"
          role="switch"
          aria-checked={on}
          data-new-group-toggle
          {...(noted ? { 'aria-describedby': info.id } : {})}
          onClick={onToggle}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-[14px] px-3.5 py-2 text-start focus-visible:outline-2"
          style={{ minHeight: 44, outlineColor: 'var(--color-ios-brand)', backgroundColor: 'var(--color-ios-card)' }}
        >
          <span
            aria-hidden="true"
            className="grid size-8 shrink-0 place-items-center rounded-full"
            style={{ color: 'var(--color-ios-brand)', backgroundColor: 'color-mix(in srgb, var(--color-ios-brand) 12%, transparent)' }}
          >
            <Glyph name="users" size={16} />
          </span>
          <span className="min-w-0 flex-1 text-body font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
            {translate(language, 'newConversation.title.group')}
          </span>
          <span
            aria-hidden="true"
            className="grid size-6 shrink-0 place-items-center rounded-full"
            style={{
              border: on ? 'none' : '1px solid color-mix(in srgb, var(--color-ios-ink-3) 50%, transparent)',
              backgroundColor: on ? 'var(--color-ios-brand)' : 'transparent',
              color: 'var(--color-ios-on-brand)',
            }}
          >
            {on ? <Glyph name="check" size={12} /> : null}
          </span>
        </button>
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
  readonly selection: readonly string[] | null;
  readonly onPick: (participantId: string) => void;
  readonly onRetry: () => void;
}) {
  /* LE SQUELETTE N'EXISTE QUE SUR CACHE VIDE — `coldStateOf` rend `ready` dès
     que le cache persisté porte le panier, même périmé : aucune attente n'est
     peinte devant des amis déjà connus. */
  if (props.state === 'loading') {
    return (
      <p aria-live="polite" className="px-4 py-6 text-center text-title" style={{ color: 'var(--color-ios-ink-3)' }}>
        {translate(currentInterfaceLanguage(), 'newConversation.friends.loading')}
      </p>
    );
  }
  if (props.state === 'offline' || props.state === 'error') {
    return (
      <div role="alert" className="grid justify-items-center gap-3 px-6 py-6 text-center">
        <p className="text-body font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
          {translate(currentInterfaceLanguage(), props.state === 'offline' ? 'common.offline' : 'newConversation.friends.unavailable')}
        </p>
        <p className="text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
          {translate(currentInterfaceLanguage(), props.state === 'offline' ? 'newConversation.friends.offline.body' : 'newConversation.friends.error.body')}
        </p>
        {props.state === 'error' ? <RetryButton onRetry={props.onRetry} /> : null}
      </div>
    );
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
  readonly selection: readonly string[] | null;
  readonly onPick: (participantId: string) => void;
  readonly onRetry: () => void;
}) {
  return (
    <section aria-labelledby="nouvelle-conversation-autres">
      <h2 id="nouvelle-conversation-autres" className="px-4 pt-3 pb-1 text-caption font-semibold" style={{ color: 'var(--color-ios-ink-3)' }}>
        {translate(currentInterfaceLanguage(), 'newConversation.others.heading')}
      </h2>
      <ul>
        {props.isError ? (
          <li role="alert" className="grid justify-items-center gap-3 px-6 py-8 text-center">
            <span style={{ color: 'var(--color-error)' }}>
              <Glyph name="warningCircle" size={28} />
            </span>
            <p className="text-body font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
              {translate(currentInterfaceLanguage(), props.online ? 'newConversation.search.unavailable' : 'common.offline')}
            </p>
            <p className="text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
              {translate(currentInterfaceLanguage(), props.online ? 'newConversation.search.error.body' : 'newConversation.search.offline.body')}
            </p>
            <RetryButton onRetry={props.onRetry} />
          </li>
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
              {...(props.selection === null ? {} : { selected: props.selection.includes(person.id) })}
              onPick={props.onPick}
            />
          ))
        )}
      </ul>
    </section>
  );
}

/**
 * UNE RANGÉE, DEUX SENS. `selected` ABSENT ⇒ mode direct, la rangée OUVRE une
 * conversation et ne se déclare rien. `selected` présent ⇒ mode groupe, la
 * rangée est une case à cocher et le DIT (`aria-pressed`) : sans cela, un
 * lecteur d'écran entendrait « bouton », toucherait, et n'apprendrait jamais
 * que quelqu'un vient d'être ajouté.
 */
function PersonRow(props: {
  readonly person: PersonSummary;
  readonly disabled: boolean;
  readonly opening: boolean;
  readonly selected?: boolean;
  readonly onPick: (participantId: string) => void;
}) {
  const name = props.person.displayName ?? props.person.username;
  /* LA PHOTO (#6975) — `PersonSummary.avatar` est servi, et la surface
     VOISINE la passait déjà (`discover-parts.tsx:222`) : deux listes de
     personnes, la même donnée, un visage d'un côté et des initiales de
     l'autre. */
  const photo = participantAvatarOf(props.person);
  const choosing = props.selected !== undefined;
  return (
    <li>
      <button
        type="button"
        disabled={props.disabled}
        data-person={props.person.id}
        {...(choosing ? { 'aria-pressed': props.selected } : {})}
        {...(props.opening ? { 'aria-busy': true } : {})}
        onClick={() => props.onPick(props.person.id)}
        className={`flex w-full items-center gap-3 px-4 py-3 text-start ${props.opening ? '' : 'disabled:opacity-50'}`}
        style={{ minHeight: 44 }}
      >
        <PeerAvatar
          presenceKey={props.person.id}
          ringRef={props.person.ring}
          initials={initialsOf(name)}
          color={colorForName(name)}
          size={40}
          {...(photo === undefined ? {} : { src: photo })}
        />
        <span className="flex-1 truncate text-body font-medium" style={{ color: 'var(--color-ios-ink)' }}>
          {name}
        </span>
        {choosing ? (
          <span
            aria-hidden="true"
            className="grid size-6 shrink-0 place-items-center rounded-full"
            style={{
              border: props.selected === true ? 'none' : '1px solid color-mix(in srgb, var(--color-ios-ink-3) 50%, transparent)',
              color: 'var(--color-ios-on-brand)',
            }}
          >
            {props.selected === true ? (
              <span data-person-check className="new-person-check grid size-6 place-items-center rounded-full" style={{ backgroundColor: 'var(--color-ios-brand)' }}>
                <Glyph name="check" size={12} />
              </span>
            ) : null}
          </span>
        ) : null}
        {props.opening ? (
          <span data-person-opening aria-hidden="true" className="grid size-6 shrink-0 place-items-center">
            <span className="new-person-spinner" />
          </span>
        ) : null}
      </button>
    </li>
  );
}

function RetryButton(props: { readonly onRetry: () => void }) {
  return (
    <button
      type="button"
      onClick={props.onRetry}
      className="grid place-items-center rounded-chip px-5 text-body font-semibold text-ios-on-brand"
      style={{ backgroundColor: 'var(--color-ios-brand)', minHeight: 44 }}
    >
      {translate(currentInterfaceLanguage(), 'common.retry')}
    </button>
  );
}
