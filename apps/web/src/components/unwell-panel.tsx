import { useQuery, type QueryClient } from '@tanstack/react-query';
import { memo, useEffect, useRef, useState } from 'react';

import type { UnwellConsentSettings } from '@meeshy/shared/types/unwell';

import { unwrap } from '@/lib/api/client';
import { apiDeps } from '@/lib/api/deps';
import { appQueryClient } from '@/lib/api/query-client';
import { relationLinksQueryOptions } from '@/lib/api/relations';
import {
  UNWELL_CONSENT_QUERY_KEY,
  clearUnwell,
  declareUnwell,
  isUnwellConsentCurrent,
  loadUnwellConsent,
  loadUnwellPersonSettings,
  saveUnwellConsent,
  saveUnwellPersonSettings,
  unwellFailure,
  unwellPersonSettingsQueryKey,
  type UnwellDeps,
  type UnwellPersonShare,
  type UnwellProblemKey,
} from '@/lib/api/unwell';
import { translateUnwell, useUnwellCatalog } from '@/lib/i18n-unwell-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { UNWELL_MINE_QUERY_KEY } from '@/lib/unwell/unwell-live';
import { unwellConsentView, unwellGestureOf, unwellHeadline, unwellSentCountText, unwellSentText, type MyUnwell } from '@/lib/unwell/unwell-view';
import { useMyUnwell, useUnwellClock, useUnwellState } from '@/lib/unwell/use-unwell';

import { SwitchRow } from './conversation-settings-section';
import { GroupedSection, SECTION_INK, SECTION_INK_2 } from './grouped-section';
import { UnwellGlyph } from './unwell-glyph';

/**
 * **« JE NE ME SENS PAS BIEN » DANS LA FICHE, LE PROFIL ET « MOI »** (#18749, SAN-02) — même forme que le sommeil
 * (`sleep-panel.tsx`, #18740) : le web AFFICHE, RÈGLE et DÉCLARE (la saisie est manuelle, un navigateur la porte).
 *
 * - **« Moi »** : l'accord se LIT avant l'interrupteur — ce qui part, à qui (tous mes Sangs, présents et à venir),
 *   combien de temps, ce que Meeshy voit, l'urgence (112), comment l'arrêter. Jamais coché par défaut ; l'activer
 *   envoie la version LUE au GET. Sous 15 ans, un message et aucun bouton. Puis le GESTE : UN tap, aucun texte ;
 *   « Ça va mieux » prend sa place une fois déclaré. Sans accord, le bouton ouvre l'accord.
 * - **La fiche et le profil d'un Sang** : « Ne se sent pas bien depuis 14:10 » pendant un état servi et non expiré, et
 *   « Prévenir si je ne me sens pas bien », coché par défaut sous l'accord global, désactivé avec une phrase sans lui.
 *   Le niveau vient du MÊME cache que la ligne du cercle (`GET /relations`) : le lien RÉEL, jamais le privilège
 *   d'équipe (G2) — un collègue sans lien n'a pas d'interrupteur ici.
 *
 * Chaque geste est OPTIMISTE : il bascule tout de suite, revient en arrière si le serveur refuse, et le dit.
 */

type PanelDeps = { readonly deps?: UnwellDeps; readonly client?: QueryClient; readonly retryMs?: number };

/** Une exclusion écrite dont le relais n'a pas fini (`503 UNWELL_BUSY`) se rejoue après ce délai, sans retour arrière. */
const RETRY_MS = 3_000;

/** L'échéance du signal OPTIMISTE, avant l'accusé ; celle que la passerelle sert la remplace aussitôt. */
const OPTIMISTIC_TTL_MS = 12 * 3_600_000;
const MINUTE_MS = 60_000;

const isBlood = (level: string | undefined): boolean => level === 'BLOOD';

function useRealLevel(userId: string, deps: UnwellDeps, client: QueryClient): string | undefined {
  const links = useQuery(relationLinksQueryOptions(deps), client);
  return links.data?.find((candidate) => candidate.userId === userId)?.effectiveLevel;
}

function useUnwellConsent(deps: UnwellDeps, client: QueryClient, enabled = true) {
  const query = useQuery({ queryKey: UNWELL_CONSENT_QUERY_KEY, enabled, queryFn: async ({ signal }) => unwrap(await loadUnwellConsent(deps, signal)) }, client);
  return query.data ?? null;
}

function usePersonSettings(userId: string, deps: UnwellDeps, client: QueryClient, enabled: boolean, retryMs: number) {
  const queryKey = unwellPersonSettingsQueryKey(userId);
  const query = useQuery({ queryKey, enabled, queryFn: async ({ signal }) => unwrap(await loadUnwellPersonSettings(deps, userId, signal)) }, client);
  const [problem, setProblem] = useState<UnwellProblemKey | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current);
  }, []);
  const send = async (shared: boolean, before: UnwellPersonShare): Promise<void> => {
    const result = await saveUnwellPersonSettings(deps, userId, shared);
    if (result.ok) {
      setProblem(null);
      return void client.setQueryData<UnwellPersonShare>(queryKey, result.data);
    }
    const key = unwellFailure(result);
    setProblem(key);
    if (key !== 'unwell.problem.busy') {
      client.setQueryData<UnwellPersonShare>(queryKey, before);
      return void client.invalidateQueries({ queryKey, exact: true });
    }
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      void send(shared, before);
    }, retryMs);
  };
  const save = async (shared: boolean): Promise<void> => {
    const before = client.getQueryData<UnwellPersonShare>(queryKey);
    if (before === undefined) return;
    setProblem(null);
    await client.cancelQueries({ queryKey });
    client.setQueryData<UnwellPersonShare>(queryKey, { shared });
    await send(shared, before);
  };
  return { settings: query.data ?? null, problem, save };
}

function Problem({ language, problem }: { readonly language: InterfaceLanguage; readonly problem: UnwellProblemKey | 'unwell.declare.needsConsent' | null }) {
  return (
    <span data-unwell-problem={problem ?? ''} role="alert" className="px-3 text-caption" style={{ color: 'var(--color-error)' }}>
      {problem === null ? '' : translateUnwell(language, problem)}
    </span>
  );
}

export const UnwellDetailCard = memo(function UnwellDetailCard({ headline }: { readonly headline: string }) {
  return (
    <div data-unwell-detail="" role="group" aria-label={headline} className="flex items-center gap-3 px-3 py-3" style={{ minHeight: 44 }}>
      <span style={{ color: 'var(--color-warn)' }}>
        <UnwellGlyph size={24} />
      </span>
      <span className="text-body font-semibold" style={{ color: SECTION_INK }}>
        {headline}
      </span>
    </div>
  );
});

/** L'état servi d'un Sang et l'interrupteur au Sang RÉEL : le corps commun de la fiche et du profil. */
function usePersonUnwell(userId: string, language: InterfaceLanguage, deps: UnwellDeps, client: QueryClient, retryMs: number) {
  const now = useUnwellClock();
  const state = useUnwellState(userId, now, client);
  const blood = isBlood(useRealLevel(userId, deps, client));
  const ready = useUnwellCatalog(language, state !== null || blood);
  const person = usePersonSettings(userId, deps, client, blood, retryMs);
  const consent = useUnwellConsent(deps, client, blood);
  return { shown: ready && (state !== null || blood), headline: state === null || !ready ? null : unwellHeadline(state, language, { now }), blood, consent, ...person };
}

function PersonBody({ name, language, person }: { readonly name: string; readonly language: InterfaceLanguage; readonly person: ReturnType<typeof usePersonUnwell> }) {
  const blocked = person.consent !== null && !isUnwellConsentCurrent(person.consent);
  return (
    <>
      {person.headline === null ? null : <UnwellDetailCard headline={person.headline} />}
      {!person.blood || person.settings === null || person.consent === null ? null : (
        <SwitchRow
          label={translateUnwell(language, 'unwell.share.title')}
          hint={translateUnwell(language, 'unwell.share.explain', { name })}
          checked={person.settings.shared && !blocked}
          disabled={blocked}
          onChange={(shared) => void person.save(shared)}
          marker="data-unwell-share"
        />
      )}
      {person.blood && blocked ? (
        <span data-unwell-needs-consent="" className="px-3 pb-2 text-caption" style={{ color: SECTION_INK_2 }}>
          {translateUnwell(language, 'unwell.share.needsConsent')}
        </span>
      ) : null}
      <Problem language={language} problem={person.problem} />
    </>
  );
}

/** La section « Ne se sent pas bien » de la fiche d'un DIRECT : l'état servi, et l'interrupteur au Sang. Ni l'un ni l'autre : rien. */
export function ConversationUnwellSection({
  userId,
  name,
  language,
  deps = apiDeps,
  client = appQueryClient,
  retryMs = RETRY_MS,
}: { readonly userId: string; readonly name: string; readonly language: InterfaceLanguage } & PanelDeps) {
  const person = usePersonUnwell(userId, language, deps, client, retryMs);
  if (!person.shown) return null;
  return (
    <div className="px-4 pb-6" data-conversation-unwell="">
      <GroupedSection id="conversation-unwell" title={translateUnwell(language, 'unwell.detail.title')} icon={<UnwellGlyph size={18} />}>
        <PersonBody name={name} language={language} person={person} />
      </GroupedSection>
    </div>
  );
}

/** La rangée « Ne se sent pas bien » du PROFIL d'un Sang : l'état servi, et l'interrupteur. */
export function ProfileUnwellRow({
  language,
  person,
  deps = apiDeps,
  client = appQueryClient,
  retryMs = RETRY_MS,
}: {
  readonly language: InterfaceLanguage;
  readonly person: { readonly id: string; readonly username: string; readonly displayName?: string | null };
} & PanelDeps) {
  const state = usePersonUnwell(person.id, language, deps, client, retryMs);
  if (!state.shown) return null;
  return (
    <div data-profile-unwell="" className="grid gap-1 rounded-card" style={{ backgroundColor: 'var(--color-ios-card)' }}>
      <PersonBody name={person.displayName ?? person.username} language={language} person={state} />
    </div>
  );
}

type MeProblem = UnwellProblemKey | 'unwell.declare.needsConsent';

/** L'accord global et le geste, avec leurs retours arrière. */
function useMeUnwell(deps: UnwellDeps, client: QueryClient) {
  const consent = useUnwellConsent(deps, client);
  const [minor, setMinor] = useState(false);
  const [problem, setProblem] = useState<MeProblem | null>(null);
  const [status, setStatus] = useState<'betterSent' | null>(null);
  const [busy, setBusy] = useState(false);
  const say = (key: MeProblem): void => {
    setProblem(key);
    if (key === 'unwell.problem.minor') setMinor(true);
  };
  const rereadConsent = (): void => void client.invalidateQueries({ queryKey: UNWELL_CONSENT_QUERY_KEY, exact: true });
  const fail = (key: MeProblem): void => {
    say(key);
    if (key === 'unwell.problem.consentRequired' || key === 'unwell.problem.stale' || key === 'unwell.problem.busy') rereadConsent();
  };
  const saveConsent = async (consented: boolean): Promise<void> => {
    const before = client.getQueryData<UnwellConsentSettings>(UNWELL_CONSENT_QUERY_KEY);
    if (before === undefined) return;
    setProblem(null);
    setStatus(null);
    const optimistic: UnwellConsentSettings = consented ? { ...before, consentedAt: new Date().toISOString(), consentVersion: before.currentVersion } : { ...before, consentedAt: null, consentVersion: null };
    void client.cancelQueries({ queryKey: UNWELL_CONSENT_QUERY_KEY });
    client.setQueryData(UNWELL_CONSENT_QUERY_KEY, optimistic);
    const result = await saveUnwellConsent(deps, consented ? { consented: true, version: before.currentVersion } : { consented: false });
    if (result.ok) {
      client.setQueryData(UNWELL_CONSENT_QUERY_KEY, result.data);
      if (!consented) client.setQueryData(UNWELL_MINE_QUERY_KEY, null);
      return;
    }
    client.setQueryData(UNWELL_CONSENT_QUERY_KEY, before);
    rereadConsent();
    say(unwellFailure(result));
  };
  const declare = async (): Promise<void> => {
    const before = client.getQueryData<MyUnwell | null>(UNWELL_MINE_QUERY_KEY) ?? null;
    const now = Date.now();
    setProblem(null);
    setStatus(null);
    setBusy(true);
    const optimistic: MyUnwell = { since: new Date(Math.floor(now / MINUTE_MS) * MINUTE_MS).toISOString(), expiresAt: new Date(now + OPTIMISTIC_TTL_MS).toISOString(), servedCount: 0 };
    client.setQueryData<MyUnwell | null>(UNWELL_MINE_QUERY_KEY, optimistic);
    const result = await declareUnwell(deps);
    setBusy(false);
    if (!result.ok) {
      client.setQueryData<MyUnwell | null>(UNWELL_MINE_QUERY_KEY, before);
      return fail(unwellFailure(result));
    }
    const served: MyUnwell = { since: result.data.since, expiresAt: result.data.expiresAt, servedCount: result.data.servedCount };
    client.setQueryData<MyUnwell | null>(UNWELL_MINE_QUERY_KEY, served);
  };
  const better = async (): Promise<void> => {
    const before = client.getQueryData<MyUnwell | null>(UNWELL_MINE_QUERY_KEY) ?? null;
    setProblem(null);
    setStatus(null);
    setBusy(true);
    client.setQueryData<MyUnwell | null>(UNWELL_MINE_QUERY_KEY, null);
    const result = await clearUnwell(deps);
    setBusy(false);
    if (result.ok) return setStatus('betterSent');
    client.setQueryData<MyUnwell | null>(UNWELL_MINE_QUERY_KEY, before);
    fail(unwellFailure(result));
  };
  return { consent, minor, problem, setProblem, status, busy, saveConsent, declare, better };
}

function Gesture({ language, me, mine, now, onNeedsConsent }: { readonly language: InterfaceLanguage; readonly me: ReturnType<typeof useMeUnwell>; readonly mine: MyUnwell | null; readonly now: number; readonly onNeedsConsent: () => void }) {
  if (me.consent === null) return null;
  const gesture = unwellGestureOf({ consent: unwellConsentView(me.consent, { minor: me.minor }), mine });
  if (gesture === 'unavailable') return null;
  const declared = gesture === 'declared';
  const marker = declared ? 'better' : gesture;
  const press = declared ? () => void me.better() : gesture === 'declare' ? () => void me.declare() : onNeedsConsent;
  return (
    <div className="grid gap-1 px-3 py-2">
      <button
        type="button"
        data-unwell-gesture={marker}
        onClick={press}
        className="btn-press inline-flex items-center justify-center gap-2 rounded-chip px-4 text-body font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ minHeight: 44, backgroundColor: declared ? 'var(--color-ios-fill)' : 'var(--color-warn)', color: declared ? SECTION_INK : 'var(--color-ios-ink)', outlineColor: 'var(--accent)' }}
      >
        <UnwellGlyph size={18} />
        {translateUnwell(language, declared ? 'unwell.better' : 'unwell.declare')}
      </button>
      <span data-unwell-sent="" role="status" aria-live="polite" className="text-caption" style={{ color: SECTION_INK_2 }}>
        {declared && mine !== null && !me.busy ? unwellSentText(mine, language, { now }) : ''}
      </span>
      {declared && mine !== null && !me.busy ? (
        <span data-unwell-sent-count="" className="text-caption" style={{ color: SECTION_INK_2 }}>
          {unwellSentCountText(language, mine.servedCount)}
        </span>
      ) : null}
      <span data-unwell-status="" role="status" aria-live="polite" className="text-caption" style={{ color: SECTION_INK_2 }}>
        {me.status === null ? '' : translateUnwell(language, 'unwell.betterSent')}
      </span>
    </div>
  );
}

const CONSENT_LINES = ['unwell.consent.what', 'unwell.consent.who', 'unwell.consent.duration', 'unwell.consent.server', 'unwell.consent.emergency', 'unwell.consent.withdraw'] as const;

/**
 * « Prévenir mes Sangs si je ne me sens pas bien » (`/me`) : sa propre section, parce qu'elle porte un ACCORD à une
 * donnée de santé (art. 9 RGPD) — ce qui part, à qui, combien de temps et comment l'arrêter se lisent AVANT
 * l'interrupteur. Couper ici efface l'état chez tous.
 */
export function MeUnwellSection({ language, deps = apiDeps, client = appQueryClient }: { readonly language: InterfaceLanguage } & PanelDeps) {
  const ready = useUnwellCatalog(language);
  const me = useMeUnwell(deps, client);
  const now = useUnwellClock();
  const mine = useMyUnwell(now, client);
  const box = useRef<HTMLDivElement>(null);
  if (!ready || me.consent === null) return null;
  const view = unwellConsentView(me.consent, { minor: me.minor });
  const openConsent = (): void => {
    const toggle = box.current?.querySelector<HTMLButtonElement>('[data-unwell-consent]');
    toggle?.scrollIntoView?.({ block: 'center' });
    toggle?.focus();
    me.setProblem('unwell.declare.needsConsent');
  };
  return (
    <GroupedSection id="me-unwell" title={translateUnwell(language, 'unwell.title')} icon={<UnwellGlyph size={18} />}>
      <div ref={box} className="grid">
        <div data-unwell-consent-text="" className="grid gap-1 px-3 pt-3 text-caption" style={{ color: SECTION_INK_2 }}>
          {CONSENT_LINES.map((key) => (
            <p key={key}>{translateUnwell(language, key)}</p>
          ))}
        </div>
        <SwitchRow label={translateUnwell(language, 'unwell.consent.toggle')} checked={view === 'on'} disabled={view === 'minor'} onChange={(on) => void me.saveConsent(on)} marker="data-unwell-consent" />
        {view === 'minor' ? (
          <span data-unwell-minor="" className="px-3 pb-2 text-caption" style={{ color: SECTION_INK_2 }}>
            {translateUnwell(language, 'unwell.problem.minor')}
          </span>
        ) : null}
        {view === 'stale' ? (
          <span data-unwell-stale="" className="px-3 pb-2 text-caption" style={{ color: SECTION_INK_2 }}>
            {translateUnwell(language, 'unwell.problem.stale')}
          </span>
        ) : null}
        <Gesture language={language} me={me} mine={mine} now={now} onNeedsConsent={openConsent} />
        <Problem language={language} problem={me.problem === 'unwell.problem.minor' ? null : me.problem} />
      </div>
    </GroupedSection>
  );
}
