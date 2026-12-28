import { useQuery, type QueryClient } from '@tanstack/react-query';
import { memo, useEffect, useRef, useState } from 'react';

import type { ActivityConsentSettings } from '@meeshy/shared/types/activity';

import { unwrap } from '@/lib/api/client';
import { apiDeps } from '@/lib/api/deps';
import { appQueryClient } from '@/lib/api/query-client';
import { relationLinksQueryOptions } from '@/lib/api/relations';
import {
  STEPS_CONSENT_QUERY_KEY,
  isStepsConsentCurrent,
  loadStepsConsent,
  loadStepsPersonSettings,
  saveStepsConsent,
  saveStepsPersonSettings,
  stepsFailure,
  stepsPersonSettingsQueryKey,
  type StepsDeps,
  type StepsPersonShare,
  type StepsProblemKey,
} from '@/lib/api/steps';
import { translateSteps, useStepsCatalog } from '@/lib/i18n-steps-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { stepsConsentView } from '@/lib/steps/steps-view';
import { useStepsHeadline, type StepsHeadline } from '@/lib/steps/use-steps';

import { SwitchRow } from './conversation-settings-section';
import { GroupedSection, SECTION_INK, SECTION_INK_2 } from './grouped-section';
import { StepsGlyph } from './steps-glyph';

/**
 * **MES PAS DU JOUR DANS LA FICHE, LE PROFIL ET « MOI »** (#18750, SAN-04) — même forme que « je ne me sens pas bien »
 * (`unwell-panel.tsx`), SANS geste : le web ne compte aucun pas, il AFFICHE et RÈGLE. Les pas partent de l'application
 * du téléphone.
 *
 * - **« Moi »** : l'accord se LIT avant l'interrupteur — ce qui part (pas et distance du jour, arrondis), à qui (tous mes
 *   Sangs, présents et à venir, chacun excluable), combien de temps (la journée), que Meeshy les voit, d'où ils
 *   viennent (le téléphone, jamais ce navigateur, et pas une mesure médicale), comment l'arrêter. Jamais coché par
 *   défaut ; l'activer envoie la version LUE au GET. Sous 15 ans, une phrase et l'interrupteur désactivé ; un texte
 *   périmé se redemande. Un retrait que la passerelle n'a pas fini d'effacer (`ACTIVITY_BUSY` : l'accord est déjà nul)
 *   reste coupé et se rejoue. De même, une exclusion par personne écrite dont le relais n'a pas fini
 *   (`ACTIVITY_BUSY`) garde son interrupteur et se rejoue.
 * - **La fiche et le profil d'un Sang** : « 6 400 pas · 4,2 km aujourd'hui » pendant un état servi, et « Partager mes
 *   pas du jour avec Awa », coché par défaut sous l'accord global, désactivé avec une phrase sans lui. Le niveau vient
 *   du MÊME cache que la ligne du cercle (`GET /relations`) : le lien RÉEL, jamais le privilège d'équipe (G2).
 *
 * Chaque bascule est OPTIMISTE : elle se voit tout de suite, revient en arrière si le serveur refuse, et le dit.
 */

type PanelDeps = { readonly deps?: StepsDeps; readonly client?: QueryClient; readonly retryMs?: number };

const RETRY_MS = 3_000;

/** Un rejeu différé, annulé au démontage : la passerelle a écrit, son relais n'a pas fini (`ACTIVITY_BUSY`). */
function useReplay(delayMs: number) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current);
  }, []);
  return (run: () => void): void => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      run();
    }, delayMs);
  };
}

const isBlood = (level: string | undefined): boolean => level === 'BLOOD';

function useRealLevel(userId: string, deps: StepsDeps, client: QueryClient): string | undefined {
  const links = useQuery(relationLinksQueryOptions(deps), client);
  return links.data?.find((candidate) => candidate.userId === userId)?.effectiveLevel;
}

function useStepsConsent(deps: StepsDeps, client: QueryClient, enabled = true) {
  const query = useQuery({ queryKey: STEPS_CONSENT_QUERY_KEY, enabled, queryFn: async ({ signal }) => unwrap(await loadStepsConsent(deps, signal)) }, client);
  return query.data ?? null;
}

function usePersonSettings(userId: string, deps: StepsDeps, client: QueryClient, enabled: boolean, retryMs: number) {
  const queryKey = stepsPersonSettingsQueryKey(userId);
  const query = useQuery({ queryKey, enabled, queryFn: async ({ signal }) => unwrap(await loadStepsPersonSettings(deps, userId, signal)) }, client);
  const [problem, setProblem] = useState<StepsProblemKey | null>(null);
  const replay = useReplay(retryMs);
  const send = async (shared: boolean, before: StepsPersonShare): Promise<void> => {
    const result = await saveStepsPersonSettings(deps, userId, shared);
    if (result.ok) {
      setProblem(null);
      return void client.setQueryData<StepsPersonShare>(queryKey, result.data);
    }
    const key = stepsFailure(result);
    setProblem(key);
    if (key === 'steps.problem.busy') return replay(() => void send(shared, before));
    client.setQueryData<StepsPersonShare>(queryKey, before);
    void client.invalidateQueries({ queryKey, exact: true });
  };
  const save = async (shared: boolean): Promise<void> => {
    const before = client.getQueryData<StepsPersonShare>(queryKey);
    if (before === undefined) return;
    setProblem(null);
    await client.cancelQueries({ queryKey });
    client.setQueryData<StepsPersonShare>(queryKey, { shared });
    await send(shared, before);
  };
  return { settings: query.data ?? null, problem, save };
}

function Problem({ language, problem }: { readonly language: InterfaceLanguage; readonly problem: StepsProblemKey | null }) {
  return (
    <span data-steps-problem={problem ?? ''} role="alert" className="px-3 text-caption" style={{ color: 'var(--color-error)' }}>
      {problem === null ? '' : translateSteps(language, problem)}
    </span>
  );
}

export const StepsDetailCard = memo(function StepsDetailCard({ text, spoken }: StepsHeadline) {
  return (
    <div data-steps-detail="" role="group" aria-label={spoken} className="flex items-center gap-3 px-3 py-3" style={{ minHeight: 44 }}>
      <span aria-hidden="true" style={{ color: SECTION_INK_2 }}>
        <StepsGlyph size={24} />
      </span>
      <span data-steps-text="" aria-hidden="true" className="text-body font-semibold" style={{ color: SECTION_INK }}>
        {text}
      </span>
    </div>
  );
});

/** L'état servi d'un Sang et l'interrupteur au Sang RÉEL : le corps commun de la fiche et du profil. */
function usePersonSteps(userId: string, name: string, language: InterfaceLanguage, deps: StepsDeps, client: QueryClient, retryMs: number) {
  const headline = useStepsHeadline(userId, name, language, client);
  const blood = isBlood(useRealLevel(userId, deps, client));
  const ready = useStepsCatalog(language, blood);
  const person = usePersonSettings(userId, deps, client, blood, retryMs);
  const consent = useStepsConsent(deps, client, blood);
  return { shown: headline !== undefined || (blood && ready), headline: headline ?? null, blood, consent, ...person };
}

function PersonBody({ name, language, person }: { readonly name: string; readonly language: InterfaceLanguage; readonly person: ReturnType<typeof usePersonSteps> }) {
  const blocked = person.consent !== null && !isStepsConsentCurrent(person.consent);
  return (
    <>
      {person.headline === null ? null : <StepsDetailCard {...person.headline} />}
      {!person.blood || person.settings === null || person.consent === null ? null : (
        <SwitchRow
          label={translateSteps(language, 'steps.share.title', { name })}
          checked={person.settings.shared && !blocked}
          disabled={blocked}
          onChange={(shared) => void person.save(shared)}
          marker="data-steps-share"
        />
      )}
      {person.blood && blocked ? (
        <span data-steps-needs-consent="" className="px-3 pb-2 text-caption" style={{ color: SECTION_INK_2 }}>
          {translateSteps(language, 'steps.share.needsConsent')}
        </span>
      ) : null}
      {person.blood ? <Problem language={language} problem={person.problem} /> : null}
    </>
  );
}

/** La section « Pas du jour » de la fiche d'un DIRECT : l'état servi, et l'interrupteur au Sang. Ni l'un ni l'autre : rien. */
export function ConversationStepsSection({
  userId,
  name,
  language,
  deps = apiDeps,
  client = appQueryClient,
  retryMs = RETRY_MS,
}: { readonly userId: string; readonly name: string; readonly language: InterfaceLanguage } & PanelDeps) {
  const person = usePersonSteps(userId, name, language, deps, client, retryMs);
  if (!person.shown) return null;
  return (
    <div className="px-4 pb-6" data-conversation-steps="">
      <GroupedSection id="conversation-steps" title={translateSteps(language, 'steps.detail.title')} icon={<StepsGlyph size={18} />}>
        <PersonBody name={name} language={language} person={person} />
      </GroupedSection>
    </div>
  );
}

/** La rangée « Pas du jour » du PROFIL d'un Sang : l'état servi, et l'interrupteur. */
export function ProfileStepsRow({
  language,
  person,
  deps = apiDeps,
  client = appQueryClient,
  retryMs = RETRY_MS,
}: {
  readonly language: InterfaceLanguage;
  readonly person: { readonly id: string; readonly username: string; readonly displayName?: string | null };
} & PanelDeps) {
  const name = person.displayName ?? person.username;
  const state = usePersonSteps(person.id, name, language, deps, client, retryMs);
  if (!state.shown) return null;
  return (
    <div data-profile-steps="" className="grid gap-1 rounded-card" style={{ backgroundColor: 'var(--color-ios-card)' }}>
      <PersonBody name={name} language={language} person={state} />
    </div>
  );
}

/** L'accord global, avec son retour arrière et le rejeu d'un retrait inachevé. */
function useMeSteps(deps: StepsDeps, client: QueryClient, retryMs: number) {
  const consent = useStepsConsent(deps, client);
  const [minor, setMinor] = useState(false);
  const [problem, setProblem] = useState<StepsProblemKey | null>(null);
  const replay = useReplay(retryMs);
  const replayWithdrawal = (): void =>
    replay(
      () =>
        void saveStepsConsent(deps, { consented: false }).then((result) => {
          if (!result.ok) return setProblem(stepsFailure(result));
          client.setQueryData(STEPS_CONSENT_QUERY_KEY, result.data);
          setProblem(null);
        }),
    );
  const saveConsent = async (consented: boolean): Promise<void> => {
    const before = client.getQueryData<ActivityConsentSettings>(STEPS_CONSENT_QUERY_KEY);
    if (before === undefined) return;
    setProblem(null);
    const optimistic: ActivityConsentSettings = consented ? { ...before, consentedAt: new Date().toISOString(), consentVersion: before.currentVersion } : { ...before, consentedAt: null, consentVersion: null };
    void client.cancelQueries({ queryKey: STEPS_CONSENT_QUERY_KEY });
    client.setQueryData(STEPS_CONSENT_QUERY_KEY, optimistic);
    const result = await saveStepsConsent(deps, consented ? { consented: true, version: before.currentVersion } : { consented: false });
    if (result.ok) return void client.setQueryData(STEPS_CONSENT_QUERY_KEY, result.data);
    const key = stepsFailure(result);
    setProblem(key);
    if (!consented && key === 'steps.problem.busy') return replayWithdrawal();
    client.setQueryData(STEPS_CONSENT_QUERY_KEY, before);
    void client.invalidateQueries({ queryKey: STEPS_CONSENT_QUERY_KEY, exact: true });
    if (key === 'steps.problem.minor') setMinor(true);
  };
  return { consent, minor, problem, saveConsent };
}

const CONSENT_LINES = ['steps.consent.what', 'steps.consent.who', 'steps.consent.duration', 'steps.consent.server', 'steps.consent.source', 'steps.consent.withdraw'] as const;

/**
 * « Partager mes pas du jour » (`/me`) : sa propre section, parce qu'elle porte un ACCORD PROPRE à une donnée de santé
 * par inférence (art. 9 RGPD, analyse du 2026-11-30 § 2.3 et § 3.1) — jamais celui de la chute, du sommeil ni du
 * malaise. Couper ici efface les pas chez tous.
 */
export function MeStepsSection({
  language,
  deps = apiDeps,
  client = appQueryClient,
  retryMs = RETRY_MS,
}: { readonly language: InterfaceLanguage } & PanelDeps) {
  const ready = useStepsCatalog(language);
  const me = useMeSteps(deps, client, retryMs);
  if (!ready || me.consent === null) return null;
  const view = stepsConsentView(me.consent, { minor: me.minor });
  return (
    <GroupedSection id="me-steps" title={translateSteps(language, 'steps.title')} icon={<StepsGlyph size={18} />}>
      <div className="grid">
        <div data-steps-consent-text="" className="grid gap-1 px-3 pt-3 text-caption" style={{ color: SECTION_INK_2 }}>
          {CONSENT_LINES.map((key) => (
            <p key={key}>{translateSteps(language, key)}</p>
          ))}
        </div>
        <SwitchRow label={translateSteps(language, 'steps.consent.toggle')} checked={view === 'on'} disabled={view === 'minor'} onChange={(on) => void me.saveConsent(on)} marker="data-steps-consent" />
        {view === 'minor' ? (
          <span data-steps-minor="" className="px-3 pb-2 text-caption" style={{ color: SECTION_INK_2 }}>
            {translateSteps(language, 'steps.problem.minor')}
          </span>
        ) : null}
        {view === 'stale' ? (
          <span data-steps-stale="" className="px-3 pb-2 text-caption" style={{ color: SECTION_INK_2 }}>
            {translateSteps(language, 'steps.problem.stale')}
          </span>
        ) : null}
        <Problem language={language} problem={me.problem === 'steps.problem.minor' ? null : me.problem} />
      </div>
    </GroupedSection>
  );
}
