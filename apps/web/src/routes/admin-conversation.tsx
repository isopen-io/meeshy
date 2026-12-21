import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type ReactNode } from 'react';
import { useStore } from 'zustand/react';

import { AdminBadge, AdminInterpretedBadge } from '@/components/admin/badges';
import { AdminDetailSheet } from '@/components/admin/detail-sheet';
import { AdminEntityChip, AdminLink } from '@/components/admin/entity-chip';
import { AdminFiche, AdminFicheSection, AdminIdentityHeader, AdminStatStrip } from '@/components/admin/fiche';
import { AdminNoted } from '@/components/admin/admin-glyph';
import { AdminPageHeader } from '@/components/admin/page-header';
import { AdminSectionScreen } from '@/components/admin/section-screen';
import { AdminDeniedInline, AdminEmptyState, AdminErrorState, AdminOfflineNotice, AdminSkeleton } from '@/components/admin/states';
import { AdminSummaryCard, AdminSummaryGrid } from '@/components/admin/summary-card';
import { agentAccess } from '@/lib/admin/agent-access';
import { conversationStateOf, ficheNameOf, sheetConversationOf } from '@/lib/admin/conversation-model';
import {
  ADMIN_CONVERSATION_SECTION_GLYPHS,
  ADMIN_CONVERSATION_SECTION_TITLES,
  ADMIN_CONVERSATION_SECTIONS,
  conversationSummaryOf,
  type AdminConversationSection,
} from '@/lib/admin/conversation-summaries';
import { interpretConversationType, interpretEncryption } from '@/lib/admin/interpret/enums';
import { initialsOf } from '@/lib/view/conversation';
import { formatCount } from '@/lib/admin/interpret/numbers';
import { useAdminOpen } from '@/lib/admin/use-admin-open';
import { useAdminReach } from '@/lib/admin/use-admin-reach';
import type { AdminDeps } from '@/lib/api/admin';
import { agentLiveQueryKey, loadAgentLive } from '@/lib/api/admin-agent';
import { adminConversationFicheKey, loadAdminConversationFiche } from '@/lib/api/admin-conversation-fiche';
import { ADMIN_CONVERSATIONS_ROOT_KEY } from '@/lib/api/admin-conversations';
import { ApiError, unwrap } from '@/lib/api/client';
import { apiDeps } from '@/lib/api/deps';
import { sessionStore } from '@/lib/api/session';
import { resolveViewer } from '@/lib/api/viewer';
import { currentAdminLanguage, suspendForAdminInterfaceCatalog, translateAdmin, type AdminLanguage } from '@/lib/i18n-admin-catalog';
import { useOnline } from '@/lib/net/online';
import { useParams } from '@/lib/router';
import { useLiveAnnouncer } from '@/lib/view/use-live-announcer';
import { useReaderLanguages } from '@/lib/view/use-reader';
import { AgentConversationControl } from '@/routes/admin-agent-parts';
import { ConversationMembers } from '@/routes/admin-conversation-members';
import { ConversationMeta } from '@/routes/admin-conversation-meta';
import { AdminConversationReading } from '@/routes/admin-conversation-reading';
import { AdminConversationSettingsSheet } from '@/routes/admin-conversation-settings-sheet';
import { AdminAnnouncement } from '@/components/admin/announcement';

/**
 * **LA FICHE D'UNE CONVERSATION** (#6862, #8876) — `/admin/conversations/$conversation`.
 *
 * De quoi comprendre la conversation sans quitter la page : qui elle est (son
 * nom, son type, son état, son chiffrement), ses chiffres (membres, messages,
 * liens de partage, agent), ses métadonnées INTERPRÉTÉES, ses membres nommés —
 * puis de quoi agir : changer un rôle, retirer un membre, configurer la
 * conversation, piloter son agent, et la LIRE.
 *
 * ## La fiche se lit par sections (spec 2026-10-04 § 3)
 *
 * L'en-tête d'identité, « Configurer » et le bandeau de chiffres restent
 * visibles ; membres, réglages et métadonnées, lecture des messages, agent,
 * communauté et liens de partage sont des CARTES résumées (chiffres déjà lus
 * par la fiche) qui ouvrent la section d'hier dans une modale (`?open=<id>`).
 * Rien du détail n'est lu tant que sa modale est fermée — et surtout pas le
 * CONTENU : même le rang souverain, qui lit sans motif, ne déclenche la lecture
 * (et sa ligne au journal) qu'en ouvrant la carte. La carte Agent n'existe que
 * si un agent est configuré (la passerelle rend 404 sur `…/live` sinon : « pas
 * d'agent », jamais une panne) ; la carte Communauté, que si la conversation en
 * a une.
 *
 * ## La lecture souveraine ne dépend pas de la fiche
 *
 * `GET …/messages` n'a besoin que de l'identifiant de la conversation, et son
 * motif écrit est le seul chemin vers le CONTENU. Si la fiche échoue (panne,
 * charge illisible), la lecture reste offerte sous l'avis d'erreur : perdre les
 * métadonnées ne doit pas fermer la seule porte qui montre ce qui s'est dit. Un
 * 403 ou un 404, eux, ferment tout — rien à lire pour qui n'en a pas le droit,
 * ou pour une conversation qui n'existe plus.
 *
 * ## Le prisme de QUI, sur cette page
 *
 * Celui de l'ADMINISTRATEUR, seule réponse honnête : cette adresse ouvre une
 * conversation de la plateforme sans membre administré, donc personne dont on
 * puisse emprunter la langue. La fenêtre de lecture de la fiche d'un membre, elle,
 * sert SA langue (`lib/admin/prisme-membre.ts`). Le viewer suit la même logique :
 * `resolveViewer` rend l'administrateur lui-même.
 *
 * ## Fail-closed comme l'inventaire
 *
 * `canManageConversations` ET le rang d'administration (`AdminSectionScreen`) ; un
 * 403 malgré tout se rend comme un refus, un 404 comme « cette conversation
 * n'existe plus » — jamais comme une panne.
 */
const defaultNow = (): Date => new Date();

type ConversationPanelProps = {
  readonly language: AdminLanguage;
  readonly conversationId: string;
  readonly deps?: AdminDeps;
  readonly now?: () => Date;
};

export function AdminConversationPanel({ language, conversationId, deps = apiDeps, now = defaultNow }: ConversationPanelProps) {
  const reach = useAdminReach();
  const online = useOnline();
  const announcer = useLiveAnnouncer();
  const queryClient = useQueryClient();
  const reader = useReaderLanguages();
  const session = useStore(sessionStore, (state) => state.session);
  const viewer = resolveViewer({ source: deps.source, session });
  const [configuring, setConfiguring] = useState(false);

  const query = useQuery({
    queryKey: adminConversationFicheKey(conversationId),
    queryFn: async ({ signal }) => unwrap(await loadAdminConversationFiche({ ...deps, conversationId, signal })),
    staleTime: 30_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const fiche = query.data;

  const agentControl =
    agentAccess({ permissions: reach.permissions, role: reach.role ?? undefined, chargement: reach.status === 'pending' }) === 'ouvert';

  /**
   * L'AGENT N'A DE CARTE QUE S'IL EXISTE. La passerelle rend 404 sur `…/live` sans
   * configuration : c'est « pas d'agent », jamais une panne — la carte ne se pose
   * pas. Même clé que le bloc de pilotage (`AgentConversationControl`) : la modale
   * relit le cache au lieu de relancer la requête.
   */
  const agentLive = useQuery({
    queryKey: agentLiveQueryKey(conversationId),
    queryFn: async ({ signal }) => unwrap(await loadAgentLive({ ...deps, conversationId, signal })),
    enabled: agentControl,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const agentStatus = agentLive.error instanceof ApiError ? agentLive.error.status : 0;
  const sections = useAdminOpen(ADMIN_CONVERSATION_SECTIONS);
  const cardsTitle = useId();

  const listTarget = { kind: 'section', section: 'conversations' } as const;
  const status = query.error instanceof ApiError ? query.error.status : 0;
  const reading = (
    <AdminFicheSection id="reading" title={translateAdmin(language, 'admin.conversation.reading.title')}>
      <AdminNoted question={translateAdmin(language, 'admin.conversation.reading.langQuestion')} text={translateAdmin(language, 'admin.conversation.reading.langNote')}>
        <span className="text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
          {translateAdmin(language, 'admin.conversation.reading.hint')}
        </span>
      </AdminNoted>
      <AdminConversationReading
        conversationId={conversationId}
        language={language}
        /* AUCUN membre administré ici : le prisme est celui du LECTEUR, et le bandeau « prisme du membre » n'a donc rien à annoncer. */
        prisme="lecteur"
        readerLanguages={reader.languages}
        viewer={viewer}
        deps={deps}
        layout="bounded"
      />
    </AdminFicheSection>
  );

  if (fiche === undefined) {
    const title = translateAdmin(language, 'admin.convDetail.title');

    if (query.isPending) {
      return (
        <div className="grid gap-6" aria-busy="true" aria-label={translateAdmin(language, 'admin.conversation.fiche.loading')} data-admin-conversation-loading>
          <AdminPageHeader language={language} title={title} place={{ section: 'conversations', fiche: true, object: null }} />
          <AdminSkeleton rows={4} />
        </div>
      );
    }

    if (status === 403) return <AdminDeniedInline language={language} />;

    if (status === 404) {
      return (
        <AdminEmptyState
          glyph="chats"
          title={translateAdmin(language, 'admin.conversation.fiche.notFound')}
          action={
            <AdminLink
              target={listTarget}
              anchor="back-to-list"
              className="inline-flex items-center rounded-chip px-5 text-body font-semibold text-ios-on-brand"
              style={{ minHeight: 44, backgroundColor: 'var(--color-ios-brand)' }}
            >
              {translateAdmin(language, 'admin.conversation.fiche.back')}
            </AdminLink>
          }
        />
      );
    }

    return (
      <div className="grid gap-6" data-admin-conversation-fiche-error>
        <AdminPageHeader language={language} title={title} place={{ section: 'conversations', fiche: true, object: null }} />
        <AdminErrorState language={language} onRetry={() => void query.refetch()} />
        {reading}
      </div>
    );
  }

  const clock = now();
  const name = ficheNameOf(fiche, language);
  const state = conversationStateOf(fiche, language);
  const encryption = interpretEncryption(fiche.settings.encryptionMode ?? 'none', language);
  const typeLabel = interpretConversationType(fiche.type, language).label;

  const stats = [
    { id: 'members', label: translateAdmin(language, 'admin.conversation.stat.members'), value: formatCount(fiche.memberCount, language) },
    { id: 'messages', label: translateAdmin(language, 'admin.conversation.stat.messages'), value: formatCount(fiche.messageCount, language) },
    { id: 'shareLinks', label: translateAdmin(language, 'admin.conversation.stat.shareLinks'), value: formatCount(fiche.shareLinkCount, language) },
    {
      id: 'agent',
      label: translateAdmin(language, 'admin.conversation.stat.agent'),
      value: translateAdmin(language, fiche.agentEnabled ? 'admin.conversation.stat.agent.on' : 'admin.conversation.stat.agent.off'),
    },
  ];

  const relire = () => {
    void queryClient.invalidateQueries({ queryKey: adminConversationFicheKey(conversationId) });
    void queryClient.invalidateQueries({ queryKey: ADMIN_CONVERSATIONS_ROOT_KEY });
  };

  /** Les cartes posées : l'agent seulement s'il est configuré (un 404 n'en dessine aucune), la communauté seulement s'il y en a une. */
  const shown = ADMIN_CONVERSATION_SECTIONS.filter((section) => {
    if (section === 'agent') return agentControl && (agentLive.data !== undefined || (agentLive.isError && agentStatus !== 404));
    if (section === 'community') return fiche.community !== null;
    return true;
  });
  const facts = { fiche, agent: agentLive.data ?? null, sovereign: reach.isSovereign };
  const cardState = (section: AdminConversationSection): 'ready' | 'error' => (section === 'agent' && agentLive.data === undefined ? 'error' : 'ready');
  const sectionTitle = (section: AdminConversationSection) => translateAdmin(language, ADMIN_CONVERSATION_SECTION_TITLES[section]);

  /** Le contenu de chaque modale : la section d'hier, telle quelle — montée seulement à l'ouverture. */
  const detail = (section: AdminConversationSection): ReactNode => {
    switch (section) {
      case 'members':
        /* Le tableau des membres porte ses gestes (rôle, retrait) : la modale large lui rend toute sa largeur. */
        return (
          <AdminFicheSection id="members" title={sectionTitle('members')}>
            <ConversationMembers
              language={language}
              conversationId={conversationId}
              conversationType={fiche.type}
              deps={deps}
              online={online}
              now={clock}
              announce={announcer.announce}
            />
          </AdminFicheSection>
        );
      case 'settings':
        return <ConversationMeta language={language} fiche={fiche} now={clock} onAnnounce={announcer.announce} />;
      case 'reading':
        return reading;
      case 'agent':
        return <AgentConversationControl conversationId={conversationId} language={language} deps={deps} onAnnounce={announcer.announce} now={now} />;
      case 'community':
        return fiche.community === null ? null : (
          <div className="grid gap-3" data-admin-conversation-community={fiche.community.id}>
            <AdminEntityChip
              language={language}
              entity={{
                kind: 'community',
                id: fiche.community.id,
                label: fiche.community.name,
                ...(fiche.community.identifier === null ? {} : { secondary: fiche.community.identifier }),
              }}
            />
          </div>
        );
      case 'links':
        return (
          <div className="grid gap-3" data-admin-conversation-links>
            <AdminNoted
              question={translateAdmin(language, 'admin.conversation.card.links.whereQuestion')}
              text={translateAdmin(language, 'admin.conversation.card.links.whereNote')}
            >
              <span className="text-body" style={{ color: 'var(--color-ios-ink-2)' }}>
                {translateAdmin(language, 'admin.conversation.card.links.hint', { count: formatCount(fiche.shareLinkCount, language) })}
              </span>
            </AdminNoted>
            {reach.opens('shareLinks') ? (
              <AdminLink
                target={{ kind: 'section', section: 'shareLinks' }}
                anchor="conversation-share-links"
                className="inline-flex w-fit items-center rounded-chip px-4 text-body font-semibold"
                style={{ minHeight: 44, border: '1px solid var(--color-edge)', color: 'var(--color-ios-brand)' }}
              >
                {translateAdmin(language, 'admin.conversation.card.links.open')}
              </AdminLink>
            ) : null}
          </div>
        );
    }
  };

  return (
    <div className="grid gap-6" data-admin-conversation-fiche>
      <AdminPageHeader
        language={language}
        title={name}
        place={{ section: 'conversations', fiche: true }}
      />
      <AdminOfflineNotice language={language} />
      <AdminFiche
        kind="conversation"
        header={
          <AdminIdentityHeader
            language={language}
            title={name}
            secondary={fiche.community === null ? typeLabel : `${typeLabel} · ${fiche.community.name}`}
            {...(fiche.avatar === null
              ? { glyph: 'chats' as const }
              : { avatar: { initials: initialsOf(name), color: 'var(--color-ios-brand)', src: fiche.avatar } })}
            badges={
              <>
                <AdminInterpretedBadge value={state} />
                <AdminInterpretedBadge value={encryption} />
                {fiche.agentEnabled ? <AdminBadge tone="info" glyph="robot">{translateAdmin(language, 'admin.conversation.badge.agent')}</AdminBadge> : null}
              </>
            }
            actions={
              <button
                type="button"
                data-admin-action="configure"
                disabled={!online}
                onClick={() => setConfiguring(true)}
                className="inline-flex items-center gap-2 rounded-chip px-5 text-body font-semibold text-ios-on-brand disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2"
                style={{ minHeight: 44, backgroundColor: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}
              >
                {translateAdmin(language, 'admin.conversation.fiche.configure')}
              </button>
            }
          />
        }
        stats={<AdminStatStrip items={stats} />}
      >
        <section aria-labelledby={cardsTitle} className="@container grid gap-3" data-admin-conversation-cards>
          <h2 id={cardsTitle} className="text-body font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
            {translateAdmin(language, 'admin.conversation.cards.title')}
          </h2>
          <AdminSummaryGrid>
            {shown.map((section) => {
              const summary = conversationSummaryOf(section, facts, language, clock);
              return (
                <AdminSummaryCard
                  key={section}
                  language={language}
                  id={section}
                  title={sectionTitle(section)}
                  glyph={ADMIN_CONVERSATION_SECTION_GLYPHS[section]}
                  values={summary.values}
                  sentence={summary.sentence}
                  state={cardState(section)}
                  onRetry={() => void agentLive.refetch()}
                  onOpen={() => sections.open(section)}
                />
              );
            })}
          </AdminSummaryGrid>
        </section>
      </AdminFiche>

      {shown.map((section) => (
        <AdminDetailSheet
          key={section}
          language={language}
          id={`conversation-${section}`}
          title={sectionTitle(section)}
          open={sections.active === section}
          onClose={sections.close}
          inAddress={sections.inAddress}
        >
          <div className="grid gap-6" data-admin-conversation-panel={section}>
            {detail(section)}
          </div>
        </AdminDetailSheet>
      ))}

      {configuring ? (
        <AdminConversationSettingsSheet
          conversation={sheetConversationOf(fiche)}
          language={language}
          deps={deps}
          onClose={() => setConfiguring(false)}
          onAnnounce={announcer.announce}
          onChanged={relire}
        />
      ) : null}
      <AdminAnnouncement text={announcer.text} tone={announcer.tone} />
    </div>
  );
}

export default function AdminConversationScreen() {
  const language = currentAdminLanguage();
  suspendForAdminInterfaceCatalog(language);
  const { conversation: conversationId } = useParams<'/admin/conversations/$conversation'>();

  return (
    <AdminSectionScreen section="conversations" language={language} title={translateAdmin(language, 'admin.nav.conversations')}>
      {() => <AdminConversationPanel language={language} conversationId={conversationId} />}
    </AdminSectionScreen>
  );
}
