import { useQuery, type QueryClient } from '@tanstack/react-query';
import { memo, useState } from 'react';

import type { MotionEmitterSettings, MotionMode } from '@meeshy/shared/types/motion';

import { unwrap } from '@/lib/api/client';
import { apiDeps } from '@/lib/api/deps';
import type { ApiResult } from '@/lib/api/http';
import {
  MOTION_EMITTER_SETTINGS_QUERY_KEY,
  loadMotionEmitterSettings,
  loadMotionPersonSettings,
  motionPersonSettingsQueryKey,
  motionSettingsFailure,
  saveMotionEmitterSettings,
  saveMotionPersonSettings,
  type MotionDeps,
  type MotionPersonShare,
  type MotionProblemKey,
} from '@/lib/api/motion';
import { appQueryClient } from '@/lib/api/query-client';
import { relationLinksQueryOptions, relationRaiseGateQueryOptions } from '@/lib/api/relations';
import { translateMotion, useMotionCatalog } from '@/lib/i18n-motion-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { motionHeadline } from '@/lib/motion/motion-view';
import { useMotionState } from '@/lib/motion/use-motion';
import { useMinuteClock } from '@/lib/phone-call/use-phone-call';

import { SwitchRow } from './conversation-settings-section';
import { SETTINGS_GLYPHS } from './glyphs-settings';
import { GroupedSection, SECTION_INK, SECTION_INK_2 } from './grouped-section';
import { MotionGlyph } from './motion-glyph';

/**
 * **LE MODE DE DÉPLACEMENT DANS LA FICHE, LE PROFIL ET « MOI »** (#18742, TEL-06) — même forme qu'« en appel »
 * (`phone-call-panel.tsx`, #18753) et que le sommeil (`sleep-panel.tsx`, #18740). Le web AFFICHE et RÈGLE : aucune API
 * de navigateur ne lit la marche, le vélo ou la voiture.
 *
 * - **Le détail** (« En voiture depuis 12 min », puis « depuis 14:05 ») n'existe que pendant un état servi et non
 *   expiré. Jamais où.
 * - **« Partager mon mode de déplacement »** (fiche et profil) : chez un Sang, ou entre deux comptes de l'équipe (le
 *   niveau d'ACCÈS servi par `GET /relations/:userId`, #16623). Opt-in, au Sang compris : JAMAIS pré-coché, seul un
 *   accord stocké ouvre ; aucun verrou. Désactivé, avec une phrase qui le dit, quand la coupure globale est active.
 * - **La coupure globale** (`/me`) : ce qui est partagé, à qui, comment l'arrêter — puis l'interrupteur, actif par
 *   défaut comme le serveur (rien ne sort sans accord par personne). Couper efface l'état chez tous.
 *
 * Chaque réglage est OPTIMISTE : il bascule au geste, revient en arrière si le serveur refuse, et le dit.
 */

type PanelDeps = { readonly deps?: MotionDeps; readonly client?: QueryClient };

/** Le cercle où le mode se partage (`device.motion`) : le Sang, et l'équipe entre elle (niveau d'accès Sang). */
function useSharedAtBlood(userId: string, deps: MotionDeps, client: QueryClient): boolean {
  const links = useQuery(relationLinksQueryOptions(deps), client);
  const linkedBlood = links.data?.find((candidate) => candidate.userId === userId)?.effectiveLevel === 'BLOOD';
  const gate = useQuery({ ...relationRaiseGateQueryOptions(deps, userId), enabled: links.isSuccess && !linkedBlood }, client);
  return linkedBlood || gate.data?.accessLevel === 'BLOOD';
}

const failureOf = (result: ApiResult<unknown>): MotionProblemKey => (result.ok ? 'motion.settings.failed' : motionSettingsFailure(result));

function useOptimisticSetting<T>(client: QueryClient, queryKey: readonly unknown[], send: (next: T) => Promise<ApiResult<T>>) {
  const [problem, setProblem] = useState<MotionProblemKey | null>(null);
  const save = async (next: T): Promise<void> => {
    const before = client.getQueryData<T>(queryKey);
    if (before === undefined) return;
    setProblem(null);
    await client.cancelQueries({ queryKey });
    client.setQueryData<T>(queryKey, next);
    const result = await send(next);
    if (result.ok) return void client.setQueryData<T>(queryKey, result.data);
    client.setQueryData<T>(queryKey, before);
    void client.invalidateQueries({ queryKey, exact: true });
    setProblem(failureOf(result));
  };
  return { problem, save };
}

function usePersonSettings(userId: string, deps: MotionDeps, client: QueryClient, enabled: boolean) {
  const queryKey = motionPersonSettingsQueryKey(userId);
  const query = useQuery({ queryKey, enabled, queryFn: async ({ signal }) => unwrap(await loadMotionPersonSettings(deps, userId, signal)) }, client);
  const { problem, save } = useOptimisticSetting<MotionPersonShare>(client, queryKey, ({ shared }) => saveMotionPersonSettings(deps, userId, shared));
  return { settings: query.data ?? null, problem, save: (shared: boolean) => save({ shared }) };
}

function useEmitterSettings(deps: MotionDeps, client: QueryClient, enabled = true) {
  const queryKey = MOTION_EMITTER_SETTINGS_QUERY_KEY;
  const query = useQuery({ queryKey, enabled, queryFn: async ({ signal }) => unwrap(await loadMotionEmitterSettings(deps, signal)) }, client);
  const { problem, save } = useOptimisticSetting<MotionEmitterSettings>(client, queryKey, ({ sharingEnabled }) => saveMotionEmitterSettings(deps, sharingEnabled));
  return { settings: query.data ?? null, problem, save: (sharingEnabled: boolean) => save({ sharingEnabled }) };
}

export const MotionDetailCard = memo(function MotionDetailCard({ headline, mode }: { readonly headline: string; readonly mode: MotionMode }) {
  return (
    <div data-motion-detail={mode} role="group" aria-label={headline} className="flex items-center gap-3 px-3 py-3" style={{ minHeight: 44 }}>
      <span style={{ color: SECTION_INK_2 }}>
        <MotionGlyph mode={mode} size={24} />
      </span>
      <span className="text-body font-semibold" style={{ color: SECTION_INK }}>
        {headline}
      </span>
    </div>
  );
});

function DetailOf({ userId, language, client }: { readonly userId: string; readonly language: InterfaceLanguage; readonly client: QueryClient }) {
  const now = Math.max(useMinuteClock(), Date.now());
  const state = useMotionState(userId, now, client);
  if (state === null) return null;
  return <MotionDetailCard headline={motionHeadline(state, language, { now })} mode={state.mode} />;
}

function SettingsProblem({ language, problem }: { readonly language: InterfaceLanguage; readonly problem: MotionProblemKey | null }) {
  return (
    <span data-motion-settings-problem={problem ?? ''} role="alert" className="px-3 text-caption" style={{ color: 'var(--color-error)' }}>
      {problem === null ? '' : translateMotion(language, problem)}
    </span>
  );
}

/** Le détail pendant un état servi, et l'interrupteur chez un Sang ou dans l'équipe : le corps commun de la fiche et du profil. */
function usePersonMotion(userId: string, language: InterfaceLanguage, deps: MotionDeps, client: QueryClient) {
  const state = useMotionState(userId, Date.now(), client);
  const offered = useSharedAtBlood(userId, deps, client);
  const ready = useMotionCatalog(language, state !== null || offered);
  const person = usePersonSettings(userId, deps, client, offered);
  const emitter = useEmitterSettings(deps, client, offered);
  return { shown: ready && (state !== null || offered), offered, ...person, globalOff: emitter.settings?.sharingEnabled === false };
}

function PersonBody({ userId, name, language, client, person }: { readonly userId: string; readonly name: string; readonly language: InterfaceLanguage; readonly client: QueryClient; readonly person: ReturnType<typeof usePersonMotion> }) {
  return (
    <>
      <DetailOf userId={userId} language={language} client={client} />
      {!person.offered || person.settings === null ? null : (
        <SwitchRow
          label={translateMotion(language, 'motion.share.title')}
          hint={translateMotion(language, 'motion.share.explain', { name })}
          checked={person.settings.shared}
          disabled={person.globalOff}
          onChange={(shared) => void person.save(shared)}
          marker="data-motion-share"
        />
      )}
      {person.offered && person.globalOff ? (
        <span data-motion-global-off="" className="px-3 pb-2 text-caption" style={{ color: SECTION_INK_2 }}>
          {translateMotion(language, 'motion.share.globalOff')}
        </span>
      ) : null}
      <SettingsProblem language={language} problem={person.problem} />
    </>
  );
}

/** La section « Déplacement » de la fiche d'un DIRECT : l'état servi, et l'interrupteur chez un Sang. Ni l'un ni l'autre : rien. */
export function ConversationMotionSection({
  userId,
  name,
  language,
  deps = apiDeps,
  client = appQueryClient,
}: { readonly userId: string; readonly name: string; readonly language: InterfaceLanguage } & PanelDeps) {
  const person = usePersonMotion(userId, language, deps, client);
  if (!person.shown) return null;
  return (
    <div className="px-4 pb-6" data-conversation-motion="">
      <GroupedSection id="conversation-motion" title={translateMotion(language, 'motion.detail.title')} icon={<MotionGlyph mode="walking" size={18} />}>
        <PersonBody userId={userId} name={name} language={language} client={client} person={person} />
      </GroupedSection>
    </div>
  );
}

/** La rangée « Déplacement » du PROFIL d'un Sang (ou d'un compte de l'équipe) : l'état servi, et l'interrupteur. */
export function ProfileMotionRow({
  language,
  person,
  deps = apiDeps,
  client = appQueryClient,
}: {
  readonly language: InterfaceLanguage;
  readonly person: { readonly id: string; readonly username: string; readonly displayName?: string | null };
} & PanelDeps) {
  const state = usePersonMotion(person.id, language, deps, client);
  if (!state.shown) return null;
  return (
    <div data-profile-motion="" className="grid gap-1 rounded-card" style={{ backgroundColor: 'var(--color-ios-card)' }}>
      <PersonBody userId={person.id} name={person.displayName ?? person.username} language={language} client={client} person={state} />
    </div>
  );
}

/**
 * « Partager mon mode de déplacement » (`/me`) : sa propre section, parce que ce qui est partagé, à qui et comment
 * l'arrêter se lisent AVANT l'interrupteur. Couper ici efface l'état chez tous mes Sangs et ferme la collecte.
 */
export function MeMotionSection({ language, deps = apiDeps, client = appQueryClient }: { readonly language: InterfaceLanguage } & PanelDeps) {
  const ready = useMotionCatalog(language);
  const { settings, problem, save } = useEmitterSettings(deps, client);
  if (!ready || settings === null) return null;
  return (
    <GroupedSection
      id="me-motion"
      title={translateMotion(language, 'motion.detail.title')}
      icon={<MotionGlyph mode="walking" size={18} />}
      note={{ label: translateMotion(language, 'motion.global.question'), text: translateMotion(language, 'motion.global.webNote'), glyph: SETTINGS_GLYPHS.info }}
    >
      <div data-motion-consent-text="" className="grid gap-1 px-3 pt-3 text-caption" style={{ color: SECTION_INK_2 }}>
        <p>{translateMotion(language, 'motion.global.what')}</p>
        <p>{translateMotion(language, 'motion.global.who')}</p>
        <p>{translateMotion(language, 'motion.global.withdraw')}</p>
      </div>
      <SwitchRow label={translateMotion(language, 'motion.global.title')} checked={settings.sharingEnabled} onChange={(on) => void save(on)} marker="data-motion-global" />
      <SettingsProblem language={language} problem={problem} />
    </GroupedSection>
  );
}
