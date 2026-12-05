import { useQuery, type QueryClient } from '@tanstack/react-query';
import { LiveAnnouncement, SILENT, type Announcement } from '@/components/live-announcement';
import { useEffect, useId, useState } from 'react';

import { CHROME_ACTION_HIT_CLASS, ChromeActionDisc } from '@/components/chrome-action';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Glyph, GlyphSvg } from '@/components/glyph';
import { SETTINGS_GLYPHS } from '@/components/glyphs-settings';
import { GroupedSection, RowIcon, SECTION_BRAND_INK, SECTION_CARD_STYLE, SECTION_INK, SECTION_INK_2 } from '@/components/grouped-section';
import { InfoHintButton, InfoHintScope, InfoHintText, useInfoHint, type InfoHint } from '@/components/info-hint';
import {
  loadActiveSessions,
  revokeOtherSessions,
  revokeSession,
  securityFailureOf,
  SESSIONS_QUERY_KEY,
  type AccountSecurityDeps,
  type ActiveSession,
  type ActiveSessions,
  type SecurityFailure,
} from '@/lib/api/account-security';
import { ApiError, unwrap } from '@/lib/api/client';
import { apiDeps } from '@/lib/api/deps';
import type { ApiResult } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { loadSessionsCatalog, sessionsTextOf, type SessionsText } from '@/lib/i18n-sessions-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import { impact, success, warning } from '@/lib/view/haptics';
import { LAYER_MOTION_MS, layerMotion } from '@/lib/view/layer-presence';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';
import { restoringRemoved } from '@/lib/view/restoring-removed';
import { orderedSessions, sessionFields, sessionTitle, withoutSessions, type SessionField } from '@/lib/view/sessions';
import { Link } from '@/routes/route-table';
import { MoreFields } from '@/routes/settings-more-fields';
import { Chevron, OfflineFade, ROW_LINK, RowText, SettingsCardsSkeleton } from '@/routes/settings-row-parts';
import { sessionsHint } from '@/routes/settings-sessions-hint';
import { loadE2eeDevicesPanel } from '@/routes/settings-panel-modules';
import { E2EE_DEVICES_PANEL, SECURITY_PANEL_PARAM } from '@/routes/settings-sections';

/**
 * **SÉCURITÉ > SESSIONS** (#6720) — miroir `ActiveSessionsView.swift`, monté
 * dans les réglages (`settings.tsx`, `?volet=securite`) et chargé à la
 * demande avec son catalogue : rien n'en entre dans la première peinture.
 *
 * - **Tout est montré** (décision porteur du 2026-10-08) : version et build,
 *   plateforme, appareil, système, navigateur, adresse IP, lieu approximatif,
 *   fuseau, ouverture, dernière activité, moyen de connexion — et
 *   l'attribution DB-IP servie avec la liste (licence CC-BY 4.0).
 * - **La courante en tête**, marquée « Cet appareil », sans geste de fermeture.
 * - **Cache d'abord** : la liste vit EN MÉMOIRE (jamais sur le disque, voir
 *   `api/account-security.ts`) ; rouvrir l'écran la peint aussitôt et la
 *   relit en silence. Le squelette n'existe que pour un cache vide.
 * - **Optimiste** : une fermeture retire la ligne au geste, la passerelle
 *   confirme, un refus la remet et le dit. Une session déjà fermée (404) est
 *   un succès. Hors ligne, aucun geste ne part : les boutons le disent.
 * - **« Mes appareils chiffrés »** (#13013) se pousse d'ici, comme sur iOS
 *   (Réglages › Sécurité) : `?volet=appareils-chiffres`.
 */

export type SecurityScreenDeps = {
  readonly load: (signal: AbortSignal) => Promise<ApiResult<ActiveSessions>>;
  readonly revoke: (sessionId: string) => Promise<ApiResult<unknown>>;
  readonly revokeOthers: () => Promise<ApiResult<number>>;
};

const gatewayDeps = (deps: AccountSecurityDeps): SecurityScreenDeps => ({
  load: (signal) => loadActiveSessions({ ...deps, signal }),
  revoke: (sessionId) => revokeSession(deps, sessionId),
  revokeOthers: () => revokeOtherSessions(deps),
});

/** Charge le catalogue de la langue AVANT le premier rendu — appelé par l'import paresseux des réglages. */
export const prepareSecurityScreen = (language: InterfaceLanguage): Promise<unknown> => loadSessionsCatalog(language);

type Pending = { readonly kind: 'one'; readonly session: ActiveSession } | { readonly kind: 'others' } | null;

const BUTTON_STYLE = { minHeight: 44, outlineColor: 'var(--color-ios-brand)' } as const;

export function SettingsSecurityScreen({
  language,
  deps = gatewayDeps(apiDeps),
  queryClient = appQueryClient,
  now = () => new Date(),
}: {
  readonly language: InterfaceLanguage;
  readonly deps?: SecurityScreenDeps;
  readonly queryClient?: QueryClient;
  readonly now?: () => Date;
}) {
  const t = sessionsTextOf(language);
  const online = useOnline();
  const [pending, setPending] = useState<Pending>(null);
  const [announce, setAnnounce] = useState<Announcement>(SILENT);
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const [returning, setReturning] = useState<ReadonlySet<string>>(new Set());
  const query = useQuery(
    {
      queryKey: SESSIONS_QUERY_KEY,
      queryFn: async ({ signal }) => unwrap(await deps.load(signal)),
      retry: false,
      gcTime: 30 * 60_000,
    },
    queryClient,
  );

  useEffect(() => {
    if (announce.text === '') return undefined;
    const handle = setTimeout(() => setAnnounce(SILENT), 4000);
    return () => clearTimeout(handle);
  }, [announce]);

  const close = async (target: NonNullable<Pending>) => {
    setPending(null);
    const snapshot = queryClient.getQueryData<ActiveSessions>(SESSIONS_QUERY_KEY);
    const closes = (session: ActiveSession) => (target.kind === 'one' ? session.id === target.session.id : !session.isCurrent);
    const removed = (snapshot?.sessions ?? []).filter(closes);
    setReturning(new Set());
    setLeaving(new Set(removed.map((session) => session.id)));
    const request = target.kind === 'one' ? deps.revoke(target.session.id) : deps.revokeOthers();
    await new Promise((resolve) => setTimeout(resolve, prefersReducedMotion() ? 0 : LAYER_MOTION_MS));
    queryClient.setQueryData<ActiveSessions | undefined>(SESSIONS_QUERY_KEY, (before) => withoutSessions(before, closes));
    setLeaving(new Set());
    const result = await request;
    const settled = result.ok || (target.kind === 'one' && securityFailureOf(result) === 'not-found');
    if (!settled) {
      warning();
      queryClient.setQueryData<ActiveSessions | undefined>(SESSIONS_QUERY_KEY, (now) =>
        snapshot === undefined
          ? now
          : { ...(now ?? snapshot), sessions: restoringRemoved({ current: now?.sessions, before: snapshot.sessions, removed, idOf: (session) => session.id }) },
      );
      setReturning(new Set(removed.map((session) => session.id)));
      setAnnounce({ text: t(target.kind === 'one' ? 'sessions.revoke.error' : 'sessions.others.error'), tone: 'error' });
      return;
    }
    const count = result.ok && typeof result.data === 'number' ? result.data : 1;
    success();
    setAnnounce({
      text:
        target.kind === 'one'
          ? t('sessions.revoke.done')
          : count === 1
            ? t('sessions.others.done.one')
            : t('sessions.others.done.other', { count: String(count) }),
      tone: 'neutral',
    });
    void queryClient.invalidateQueries({ queryKey: SESSIONS_QUERY_KEY });
  };

  const view = query.data;
  const failure: SecurityFailure | null = query.error instanceof ApiError ? securityFailureOf(query.error) : query.error === null ? null : 'unavailable';
  const sessions = view === undefined ? [] : orderedSessions(view.sessions);
  const current = sessions.filter((session) => session.isCurrent);
  const others = sessions.filter((session) => !session.isCurrent);
  const card = (session: ActiveSession) =>
    view === undefined ? null : (
      <SessionCard
        key={session.id}
        session={session}
        language={language}
        t={t}
        now={now()}
        approximate={view.geolocation?.approximate ?? true}
        placeNote={view.geolocation === null ? undefined : sessionsHint(t, 'sessions.field.place.question', 'sessions.attribution.note')}
        disabled={!online}
        leaving={leaving.has(session.id)}
        returning={returning.has(session.id)}
        onRevoke={() => setPending({ kind: 'one', session })}
      />
    );

  return (
    <div className="relative flex h-dvh flex-col overflow-hidden pt-safe" data-settings-security>
      <header className="flex shrink-0 items-center gap-1 px-2" style={{ height: 64 }}>
        <Link
          to="settings"
          aria-label={t('sessions.back')}
          className={`${CHROME_ACTION_HIT_CLASS} focus-visible:outline-2 focus-visible:outline-offset-2`}
          style={{ color: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}
        >
          <ChromeActionDisc>
            <Glyph name="caretLeft" size={16} className="rtl:-scale-x-100" />
          </ChromeActionDisc>
        </Link>
        <h1 className="min-w-0 flex-1 truncate text-body font-semibold" style={{ color: SECTION_INK }}>
          {t('sessions.title')}
        </h1>
      </header>
      <main id="contenu" className="flex-1 overflow-y-auto px-4 pb-safe">
        <InfoHintScope>
        <div className="mx-auto grid max-w-xl gap-6 pb-24" style={{ paddingTop: 8 }}>
          <OfflineFade online={online}>
            <p role="status" data-sessions-offline className="rounded-card px-3.5 py-3 text-caption" style={{ ...SECTION_CARD_STYLE, color: SECTION_INK }}>
              {t('sessions.offline')}
            </p>
          </OfflineFade>
          <GroupedSection id="sessions-title" title={t('sessions.section').toLocaleUpperCase(language)} icon={<GlyphSvg glyph={SETTINGS_GLYPHS.shieldCheck} size={12} />} card={false}>
            <p data-sessions-intro className="ps-1 text-caption" style={{ color: SECTION_INK_2 }}>
              {t('sessions.intro')}
            </p>
            {view === undefined ? (
              failure === null ? (
                <SettingsCardsSkeleton marker="data-sessions-loading" label={t('sessions.loading')} />
              ) : (
                <SessionsError t={t} failure={failure} online={online} onRetry={() => void query.refetch()} />
              )
            ) : sessions.length === 0 ? (
              <div data-sessions-empty className="grid gap-1 rounded-card p-4 text-center" style={SECTION_CARD_STYLE}>
                <span className="text-body font-semibold" style={{ color: SECTION_INK }}>
                  {t('sessions.empty.title')}
                </span>
                <span className="text-caption" style={{ color: SECTION_INK_2 }}>
                  {t('sessions.empty.body')}
                </span>
              </div>
            ) : (
              <>
                {current.length === 0 ? null : (
                  <>
                    <h3 data-sessions-subtitle="current" className="ps-1 text-caption font-semibold" style={{ color: SECTION_INK_2 }}>
                      {t('sessions.current')}
                    </h3>
                    <ul className="grid gap-2">{current.map(card)}</ul>
                  </>
                )}
                {others.length === 0 ? null : (
                  <>
                    <h3 data-sessions-subtitle="others" className="ps-1 text-caption font-semibold" style={{ color: SECTION_INK_2 }}>
                      {t('sessions.section.others')}
                    </h3>
                    <ul className="grid gap-2">{others.map(card)}</ul>
                    <button
                      type="button"
                      data-sessions-revoke-others
                      disabled={!online}
                      onClick={() => setPending({ kind: 'others' })}
                      className="btn-press flex items-center justify-center gap-2 rounded-card px-4 text-body font-semibold focus-visible:outline-2 disabled:opacity-40"
                      style={{ ...SECTION_CARD_STYLE, ...BUTTON_STYLE, color: 'var(--color-error)' }}
                    >
                      <GlyphSvg glyph={SETTINGS_GLYPHS.signOut} size={16} className="rtl:-scale-x-100" />
                      {t('sessions.others')}
                    </button>
                  </>
                )}
              </>
            )}
            {view === undefined || view.geolocation === null ? null : (
              <p data-sessions-attribution className="ps-1 text-caption" style={{ color: SECTION_INK_2 }}>
                <a
                  href={view.geolocation.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`underline focus-visible:outline-2 ${SECTION_BRAND_INK}`}
                  style={{ outlineColor: 'var(--color-ios-brand)' }}
                >
                  {view.geolocation.text}
                </a>
              </p>
            )}
          </GroupedSection>
          <GroupedSection id="security-e2ee" title={t('e2eeDevices.section').toLocaleUpperCase(language)} icon={<Glyph name="lock" size={12} />}>
            <p data-settings-e2ee-lead className="px-3.5 pt-2.5 text-caption" style={{ color: SECTION_INK_2 }}>
              {t('e2eeDevices.section.lead')}
            </p>
            <Link
              to="settings"
              search={{ [SECURITY_PANEL_PARAM]: E2EE_DEVICES_PANEL }}
              data-settings-e2ee-devices-row
              onPointerDown={() => void loadE2eeDevicesPanel()}
              {...ROW_LINK}
            >
              <RowIcon>
                <Glyph name="lock" size={15} />
              </RowIcon>
              <RowText label={t('e2eeDevices.row')} />
              <Chevron />
            </Link>
          </GroupedSection>
        </div>
        </InfoHintScope>
      </main>
      {pending === null ? null : (
        <ConfirmDialog
          name={pending.kind === 'one' ? 'revoke-session' : 'revoke-other-sessions'}
          title={t(pending.kind === 'one' ? 'sessions.revoke.title' : 'sessions.others.title')}
          body={pending.kind === 'one' ? t('sessions.revoke.body', { device: sessionTitle(pending.session, t) }) : t('sessions.others.body')}
          cancelLabel={t('sessions.cancel')}
          confirmLabel={t(pending.kind === 'one' ? 'sessions.revoke' : 'sessions.others')}
          tone="destructive"
          onConfirm={() => void close(pending)}
          onCancel={() => setPending(null)}
        />
      )}
      <LiveAnnouncement text={announce.text} tone={announce.tone} marker="sessions" />
    </div>
  );
}

/**
 * Ce qui permet de RECONNAÎTRE une session, lu sans geste (règle 7 de l'épure,
 * #17594) : d'où, ouverte quand, active quand. Le détail technique (adresse IP,
 * fuseau, système, navigateur, méthode) vit derrière « Plus ».
 */
const SESSION_REST_FIELDS: ReadonlySet<string> = new Set(['place', 'opened', 'lastActive']);

function SessionCard({
  session,
  language,
  t,
  now,
  approximate,
  placeNote,
  disabled,
  leaving,
  returning,
  onRevoke,
}: {
  readonly session: ActiveSession;
  readonly language: InterfaceLanguage;
  readonly t: SessionsText;
  readonly now: Date;
  readonly approximate: boolean;
  readonly placeNote: InfoHint | undefined;
  readonly disabled: boolean;
  readonly leaving: boolean;
  readonly returning: boolean;
  readonly onRevoke: () => void;
}) {
  const title = sessionTitle(session, t);
  const titleId = useId();
  const tint = session.isCurrent ? 'var(--color-success)' : 'var(--color-ios-brand)';
  const cardStyle = { ...SECTION_CARD_STYLE, borderColor: `color-mix(in srgb, ${tint} 40%, transparent)` };
  return (
    <li
      data-session={session.id}
      data-session-current={session.isCurrent ? '' : undefined}
      className="grid gap-2 rounded-card p-4"
      {...(leaving || returning ? layerMotion(leaving, cardStyle) : { style: cardStyle })}
    >
      <div data-session-heading className="flex flex-wrap items-center gap-2">
        <span id={titleId} className="min-w-0 flex-1 break-words text-body font-semibold" style={{ color: SECTION_INK }}>
          {title}
        </span>
        {session.isTrusted ? <Badge tint="var(--color-ios-brand)">{t('sessions.trusted')}</Badge> : null}
        {session.isCurrent ? null : (
          <button
            type="button"
            data-session-revoke={session.id}
            aria-label={t('sessions.revoke.label', { device: title })}
            disabled={disabled}
            onClick={onRevoke}
            className="btn-press ms-auto inline-flex shrink-0 items-center gap-2 rounded-chip px-3 text-caption font-semibold focus-visible:outline-2 disabled:opacity-40"
            style={{ ...BUTTON_STYLE, color: 'var(--color-error)', border: '1px solid var(--color-edge)' }}
          >
            {t('sessions.revoke.short')}
          </button>
        )}
      </div>
      <MoreFields
        fields={sessionFields(session, { language, now, t, approximate })}
        rest={SESSION_REST_FIELDS}
        moreLabel={t('sessions.more')}
        subjectId={titleId}
        rowOf={(field, { revealed }) => <FieldRow key={field.key} field={field} revealed={revealed} note={field.key === 'place' ? placeNote : undefined} />}
      />
    </li>
  );
}

/** Une ligne de la fiche ; le lieu porte un (i) qui dit d'où il vient, et sa note se lit dans la définition — un `dl` ne porte que des termes et des définitions. */
function FieldRow({ field, revealed, note }: { readonly field: SessionField; readonly revealed: boolean; readonly note: InfoHint | undefined }) {
  const state = useInfoHint();
  return (
    <div data-session-field={field.key} data-more-revealed={revealed ? '' : undefined} style={{ display: 'contents' }}>
      <dt className="flex items-center gap-0.5" style={{ color: SECTION_INK_2 }}>
        {field.label}
        {note === undefined ? null : <InfoHintButton hint={note} state={state} />}
      </dt>
      <dd className="min-w-0 break-words" style={{ color: SECTION_INK }} {...(field.ltr ? { dir: 'ltr' } : {})}>
        {field.value}
        {note === undefined ? null : <InfoHintText hint={note} state={state} inline />}
      </dd>
    </div>
  );
}

function Badge({ tint, children }: { readonly tint: string; readonly children: string }) {
  return (
    <span className="rounded-chip px-2 py-0.5 text-caption font-semibold" style={{ color: tint, backgroundColor: `color-mix(in srgb, ${tint} 14%, transparent)` }}>
      {children}
    </span>
  );
}


function SessionsError({
  t,
  failure,
  online,
  onRetry,
}: {
  readonly t: SessionsText;
  readonly failure: SecurityFailure;
  readonly online: boolean;
  readonly onRetry: () => void;
}) {
  return (
    <div role="alert" data-sessions-error={failure} className="grid gap-2 rounded-card p-4 text-center" style={SECTION_CARD_STYLE}>
      {failure === 'offline' && !online ? null : (
        <span className="text-body" style={{ color: SECTION_INK }}>
          {t(failure === 'signed-out' ? 'sessions.signedOut' : failure === 'offline' ? 'sessions.offline' : 'sessions.error.title')}
        </span>
      )}
      {failure === 'signed-out' ? null : (
        <button
          type="button"
          onClick={() => {
            impact('light');
            onRetry();
          }}
          className={`btn-press rounded-chip px-4 text-body font-semibold focus-visible:outline-2 ${SECTION_BRAND_INK}`}
          style={{ ...BUTTON_STYLE, justifySelf: 'center' }}
        >
          {t('sessions.error.retry')}
        </button>
      )}
    </div>
  );
}
