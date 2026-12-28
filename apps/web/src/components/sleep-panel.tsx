import { useQuery, type QueryClient } from '@tanstack/react-query';
import { memo, useState } from 'react';

import type { SleepConsentSettings, SleepStateValue } from '@meeshy/shared/types/sleep';

import { unwrap } from '@/lib/api/client';
import { apiDeps } from '@/lib/api/deps';
import type { ApiFailure } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { relationLinksQueryOptions, relationRaiseGateQueryOptions } from '@/lib/api/relations';
import {
  SLEEP_CONSENT_QUERY_KEY,
  isSleepConsentCurrent,
  loadSleepConsent,
  loadSleepPersonSettings,
  reportSleepByHand,
  saveSleepConsent,
  saveSleepPersonSettings,
  sleepConsentFailure,
  sleepPersonSettingsQueryKey,
  type SleepDeps,
  type SleepPersonShare,
  type SleepProblemKey,
} from '@/lib/api/sleep';
import { translateSleep, useSleepCatalog } from '@/lib/i18n-sleep-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { sleepHeadline } from '@/lib/sleep/sleep-view';
import { useSleepClock, useSleepState } from '@/lib/sleep/use-sleep';

import { SwitchRow } from './conversation-settings-section';
import { SETTINGS_GLYPHS } from './glyphs-settings';
import { GroupedSection, SECTION_INK, SECTION_INK_2 } from './grouped-section';
import { SleepGlyph } from './sleep-glyph';

/**
 * **LE SOMMEIL DANS LA FICHE, LE PROFIL ET « MOI »** (#18740, TEL-04) — même forme qu'« en appel »
 * (`phone-call-panel.tsx`, #18753). Le web AFFICHE, RÈGLE et CORRIGE ; il ne déduit rien (un navigateur ne voit pas la
 * charge de nuit).
 *
 * - **Le détail** (« Dort depuis 23:40 », « Réveillé·e depuis 7:05 ») n'existe que pendant un état servi et non expiré.
 * - **« Partager mon sommeil »** (fiche et profil) : dès Proche, ou entre deux comptes de l'équipe (le niveau d'ACCÈS
 *   servi par `GET /relations/:userId`, #16623). Jamais pré-coché, au Proche comme au Sang : seul un accord stocké
 *   ouvre. Désactivé, avec une phrase qui le dit, tant que l'accord global n'est pas donné sur la version courante.
 * - **L'accord global** (`/me`) : ce qui est partagé, à qui, comment le retirer — puis l'interrupteur, jamais coché par
 *   défaut, qui envoie la version LUE au GET. Sous 15 ans, un message, pas un plantage. Une fois l'accord donné, la
 *   correction à la main : « Je dors », « Je suis réveillé·e » (`source: 'manual'`).
 *
 * Chaque réglage est OPTIMISTE : il bascule au geste, revient en arrière si le serveur refuse, et le dit.
 */

type PanelDeps = { readonly deps?: SleepDeps; readonly client?: QueryClient };

/** Le cercle où le sommeil se partage (`device.sleep`, dès Proche) : le Proche, le Sang, et l'équipe entre elle. */
const SLEEP_LEVELS: ReadonlySet<string> = new Set(['CLOSE', 'BLOOD']);

function useSleepOffered(userId: string, deps: SleepDeps, client: QueryClient): boolean {
  const links = useQuery(relationLinksQueryOptions(deps), client);
  const level = links.data?.find((candidate) => candidate.userId === userId)?.effectiveLevel;
  const linked = level !== undefined && SLEEP_LEVELS.has(level);
  const gate = useQuery({ ...relationRaiseGateQueryOptions(deps, userId), enabled: links.isSuccess && !linked }, client);
  const access = gate.data?.accessLevel;
  return linked || (access !== undefined && SLEEP_LEVELS.has(access));
}

const failureOf = (result: ApiFailure): SleepProblemKey => sleepConsentFailure(result);

function useSleepConsent(deps: SleepDeps, client: QueryClient, enabled = true) {
  const queryKey = SLEEP_CONSENT_QUERY_KEY;
  const query = useQuery({ queryKey, enabled, queryFn: async ({ signal }) => unwrap(await loadSleepConsent(deps, signal)) }, client);
  const [problem, setProblem] = useState<SleepProblemKey | null>(null);
  const save = async (consented: boolean): Promise<void> => {
    const before = client.getQueryData<SleepConsentSettings>(queryKey);
    if (before === undefined) return;
    setProblem(null);
    const optimistic: SleepConsentSettings = consented
      ? { ...before, consentedAt: new Date().toISOString(), consentVersion: before.currentVersion }
      : { ...before, consentedAt: null, consentVersion: null };
    void client.cancelQueries({ queryKey });
    client.setQueryData<SleepConsentSettings>(queryKey, optimistic);
    const result = await saveSleepConsent(deps, consented ? { consented: true, version: before.currentVersion } : { consented: false });
    if (result.ok) return void client.setQueryData<SleepConsentSettings>(queryKey, result.data);
    client.setQueryData<SleepConsentSettings>(queryKey, before);
    void client.invalidateQueries({ queryKey, exact: true });
    setProblem(failureOf(result));
  };
  return { settings: query.data ?? null, current: isSleepConsentCurrent(query.data ?? null), problem, setProblem, save };
}

function usePersonSettings(userId: string, deps: SleepDeps, client: QueryClient, enabled: boolean) {
  const queryKey = sleepPersonSettingsQueryKey(userId);
  const query = useQuery({ queryKey, enabled, queryFn: async ({ signal }) => unwrap(await loadSleepPersonSettings(deps, userId, signal)) }, client);
  const [problem, setProblem] = useState<SleepProblemKey | null>(null);
  const save = async (shared: boolean): Promise<void> => {
    const before = client.getQueryData<SleepPersonShare>(queryKey);
    if (before === undefined) return;
    setProblem(null);
    await client.cancelQueries({ queryKey });
    client.setQueryData<SleepPersonShare>(queryKey, { shared });
    const result = await saveSleepPersonSettings(deps, userId, shared);
    if (result.ok) return void client.setQueryData<SleepPersonShare>(queryKey, result.data);
    client.setQueryData<SleepPersonShare>(queryKey, before);
    void client.invalidateQueries({ queryKey, exact: true });
    setProblem(failureOf(result));
  };
  return { settings: query.data ?? null, problem, save };
}

export const SleepDetailCard = memo(function SleepDetailCard({ headline, awake }: { readonly headline: string; readonly awake: boolean }) {
  return (
    <div data-sleep-detail={awake ? 'awake' : 'asleep'} role="group" aria-label={headline} className="flex items-center gap-3 px-3 py-3" style={{ minHeight: 44 }}>
      <span style={{ color: SECTION_INK_2 }}>
        <SleepGlyph awake={awake} size={24} />
      </span>
      <span className="text-body font-semibold" style={{ color: SECTION_INK }}>
        {headline}
      </span>
    </div>
  );
});

function DetailOf({ userId, language, client }: { readonly userId: string; readonly language: InterfaceLanguage; readonly client: QueryClient }) {
  const state = useSleepState(userId, useSleepClock(), client);
  if (state === null) return null;
  return <SleepDetailCard headline={sleepHeadline(state, language)} awake={state.state === 'awake'} />;
}

function SettingsProblem({ language, problem }: { readonly language: InterfaceLanguage; readonly problem: SleepProblemKey | null }) {
  return (
    <span data-sleep-settings-problem={problem ?? ''} role="alert" className="px-3 text-caption" style={{ color: 'var(--color-error)' }}>
      {problem === null ? '' : translateSleep(language, problem)}
    </span>
  );
}

/** Le détail pendant un état servi, et l'interrupteur dès Proche ou dans l'équipe : le corps commun de la fiche et du profil. */
function usePersonSleep(userId: string, language: InterfaceLanguage, deps: SleepDeps, client: QueryClient) {
  const state = useSleepState(userId, useSleepClock(), client);
  const offered = useSleepOffered(userId, deps, client);
  const ready = useSleepCatalog(language, state !== null || offered);
  const person = usePersonSettings(userId, deps, client, offered);
  const consent = useSleepConsent(deps, client, offered);
  return { shown: ready && (state !== null || offered), offered, ...person, consentKnown: consent.settings !== null, consentCurrent: consent.current };
}

function PersonBody({ userId, name, language, client, person }: { readonly userId: string; readonly name: string; readonly language: InterfaceLanguage; readonly client: QueryClient; readonly person: ReturnType<typeof usePersonSleep> }) {
  const blocked = person.consentKnown && !person.consentCurrent;
  return (
    <>
      <DetailOf userId={userId} language={language} client={client} />
      {!person.offered || person.settings === null || !person.consentKnown ? null : (
        <SwitchRow
          label={translateSleep(language, 'sleep.share.title')}
          hint={translateSleep(language, 'sleep.share.explain', { name })}
          checked={person.settings.shared}
          disabled={blocked}
          onChange={(shared) => void person.save(shared)}
          marker="data-sleep-share"
        />
      )}
      {person.offered && blocked ? (
        <span data-sleep-needs-consent="" className="px-3 pb-2 text-caption" style={{ color: SECTION_INK_2 }}>
          {translateSleep(language, 'sleep.share.needsConsent')}
        </span>
      ) : null}
      <SettingsProblem language={language} problem={person.problem} />
    </>
  );
}

/** La section « Sommeil » de la fiche d'un DIRECT : l'état servi, et l'interrupteur dès Proche. Ni l'un ni l'autre : rien. */
export function ConversationSleepSection({
  userId,
  name,
  language,
  deps = apiDeps,
  client = appQueryClient,
}: { readonly userId: string; readonly name: string; readonly language: InterfaceLanguage } & PanelDeps) {
  const person = usePersonSleep(userId, language, deps, client);
  if (!person.shown) return null;
  return (
    <div className="px-4 pb-6" data-conversation-sleep="">
      <GroupedSection id="conversation-sleep" title={translateSleep(language, 'sleep.detail.title')} icon={<SleepGlyph awake={false} size={18} />}>
        <PersonBody userId={userId} name={name} language={language} client={client} person={person} />
      </GroupedSection>
    </div>
  );
}

/** La rangée « Sommeil » du PROFIL d'un Proche ou d'un Sang (ou d'un compte de l'équipe) : l'état servi, et l'interrupteur. */
export function ProfileSleepRow({
  language,
  person,
  deps = apiDeps,
  client = appQueryClient,
}: {
  readonly language: InterfaceLanguage;
  readonly person: { readonly id: string; readonly username: string; readonly displayName?: string | null };
} & PanelDeps) {
  const state = usePersonSleep(person.id, language, deps, client);
  if (!state.shown) return null;
  return (
    <div data-profile-sleep="" className="grid gap-1 rounded-card" style={{ backgroundColor: 'var(--color-ios-card)' }}>
      <PersonBody userId={person.id} name={person.displayName ?? person.username} language={language} client={client} person={state} />
    </div>
  );
}

const MANUAL: ReadonlyArray<{ readonly state: SleepStateValue; readonly key: 'sleep.manual.asleep' | 'sleep.manual.awake' }> = [
  { state: 'asleep', key: 'sleep.manual.asleep' },
  { state: 'awake', key: 'sleep.manual.awake' },
];

/** La correction à la main : un geste, `source: 'manual'`, depuis maintenant. Offerte seulement sous un accord courant. */
function ManualCorrection({ language, deps, onProblem, onRefused }: { readonly language: InterfaceLanguage; readonly deps: SleepDeps; readonly onProblem: (problem: SleepProblemKey | null) => void; readonly onRefused: () => void }) {
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const send = async (state: SleepStateValue): Promise<void> => {
    setBusy(true);
    setSent(false);
    onProblem(null);
    const result = await reportSleepByHand(deps, { state, now: Date.now() });
    setBusy(false);
    if (result.ok) return setSent(true);
    if (result.code === 'SLEEP_CONSENT_REQUIRED') onRefused();
    onProblem(failureOf(result));
  };
  return (
    <div role="group" aria-label={translateSleep(language, 'sleep.manual.title')} className="grid gap-1 px-3 py-2">
      <div className="flex flex-wrap gap-2">
        {MANUAL.map(({ state, key }) => (
          <button
            key={state}
            type="button"
            data-sleep-manual={state}
            disabled={busy}
            onClick={() => void send(state)}
            className="btn-press inline-flex items-center gap-1.5 rounded-chip px-3 text-body font-semibold disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{ minHeight: 44, backgroundColor: 'var(--color-ios-fill)', color: SECTION_INK, outlineColor: 'var(--accent)' }}
          >
            <SleepGlyph awake={state === 'awake'} size={16} />
            {translateSleep(language, key)}
          </button>
        ))}
      </div>
      <span data-sleep-manual-status="" role="status" aria-live="polite" className="text-caption" style={{ color: SECTION_INK_2 }}>
        {sent ? translateSleep(language, 'sleep.manual.sent') : ''}
      </span>
    </div>
  );
}

/**
 * « Partager mon sommeil » (`/me`) : sa propre section, parce qu'elle porte un ACCORD (art. 9 RGPD par inférence) et
 * non un simple réglage — ce qui est partagé, à qui, comment le retirer, se lisent AVANT l'interrupteur. Couper ici
 * efface l'état chez tous et ferme la collecte.
 */
export function MeSleepSection({ language, deps = apiDeps, client = appQueryClient }: { readonly language: InterfaceLanguage } & PanelDeps) {
  const ready = useSleepCatalog(language);
  const consent = useSleepConsent(deps, client);
  if (!ready || consent.settings === null) return null;
  return (
    <GroupedSection
      id="me-sleep"
      title={translateSleep(language, 'sleep.detail.title')}
      icon={<SleepGlyph awake={false} size={18} />}
      note={{ label: translateSleep(language, 'sleep.global.question'), text: translateSleep(language, 'sleep.global.webNote'), glyph: SETTINGS_GLYPHS.info }}
    >
      <div data-sleep-consent-text="" className="grid gap-1 px-3 pt-3 text-caption" style={{ color: SECTION_INK_2 }}>
        <p>{translateSleep(language, 'sleep.global.what')}</p>
        <p>{translateSleep(language, 'sleep.global.who')}</p>
        <p>{translateSleep(language, 'sleep.global.withdraw')}</p>
      </div>
      <SwitchRow label={translateSleep(language, 'sleep.global.title')} checked={consent.current} onChange={(on) => void consent.save(on)} marker="data-sleep-global" />
      {consent.current ? (
        <ManualCorrection language={language} deps={deps} onProblem={consent.setProblem} onRefused={() => void client.invalidateQueries({ queryKey: SLEEP_CONSENT_QUERY_KEY })} />
      ) : null}
      <SettingsProblem language={language} problem={consent.problem} />
    </GroupedSection>
  );
}
