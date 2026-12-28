import { useQuery, type QueryClient } from '@tanstack/react-query';
import { memo, useEffect, useRef, useState } from 'react';

import type { CallAvailabilityDuration } from '@meeshy/shared/types/call-availability';

import {
  callAvailabilityFailure,
  callAvailabilityPersonSettingsQueryKey,
  clearCallAvailability,
  loadCallAvailabilityPersonSettings,
  loadMyCallAvailability,
  saveCallAvailabilityPersonSettings,
  setCallAvailability,
  type CallAvailabilityDeps,
  type CallAvailabilityPersonShare,
  type CallAvailabilityProblemKey,
  type MyCallAvailability,
} from '@/lib/api/call-availability';
import { unwrap } from '@/lib/api/client';
import { apiDeps } from '@/lib/api/deps';
import type { ApiFailure } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { relationLinksQueryOptions } from '@/lib/api/relations';
import { CALL_AVAILABILITY_MINE_QUERY_KEY } from '@/lib/call-availability/call-availability-live';
import {
  callAvailabilityHeadline,
  callAvailabilityOfferedAt,
  liveMyCallAvailability,
  myCallAvailabilityText,
  eveningOffered,
  optimisticCallAvailability,
} from '@/lib/call-availability/call-availability-view';
import { useCallAvailabilityClock, useCallAvailabilityState } from '@/lib/call-availability/use-call-availability';
import { translateCallAvailability, useCallAvailabilityCatalog } from '@/lib/i18n-call-availability-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { deviceTimeZone } from '@/lib/local-time/local-time-report';

import { CallAvailabilityGlyph } from './call-availability-glyph';
import { SwitchRow } from './conversation-settings-section';
import { GroupedSection, SECTION_INK, SECTION_INK_2 } from './grouped-section';

/**
 * **« DISPO POUR UN APPEL » DANS « MOI », LA FICHE ET LE PROFIL** (#18743, TEL-07) — même forme que « je ne me sens pas
 * bien » (`unwell-panel.tsx`), sans rien de la santé : ni accord global, ni garde d'âge. Le geste vaut accord.
 *
 * - **« Moi »** : deux choix d'un tap, « 1 heure » et « Ce soir » (jusqu'à minuit local, 12 h au plus). Une fois posé,
 *   « Dispo jusqu'à 18:30 » et « Plus dispo ». Mon statut se RELIT (`GET /me/call-availability`) pour qu'un statut posé
 *   sur un autre appareil s'affiche ici ; le cache le sert d'abord.
 * - **La fiche et le profil d'un Ami (et au-dessus)** : « Dispo pour un appel jusqu'à 18:30 » pendant un état servi, et
 *   « Lui montrer quand je suis dispo pour un appel », coché par défaut. Le niveau vient du MÊME cache que la ligne du
 *   cercle (`GET /relations`) : le lien RÉEL.
 *
 * Chaque geste est OPTIMISTE : il bascule tout de suite, revient en arrière si le serveur refuse, et le dit. Un `503
 * CALL_AVAILABILITY_BUSY` sur l'exclusion d'une personne garde l'interrupteur (l'exclusion est écrite) et se rejoue.
 */

type PanelDeps = { readonly deps?: CallAvailabilityDeps; readonly client?: QueryClient; readonly retryMs?: number };

const RETRY_MS = 3_000;
const FALLBACK_TIME_ZONE = 'UTC';

function Problem({ language, problem }: { readonly language: InterfaceLanguage; readonly problem: CallAvailabilityProblemKey | null }) {
  return (
    <span data-call-availability-problem={problem ?? ''} role="alert" className="px-3 text-caption" style={{ color: 'var(--color-error)' }}>
      {problem === null ? '' : translateCallAvailability(language, problem)}
    </span>
  );
}

function useRealLevel(userId: string, deps: CallAvailabilityDeps, client: QueryClient): string | undefined {
  const links = useQuery(relationLinksQueryOptions(deps), client);
  return links.data?.find((candidate) => candidate.userId === userId)?.effectiveLevel;
}

function usePersonSettings(userId: string, deps: CallAvailabilityDeps, client: QueryClient, enabled: boolean, retryMs: number) {
  const queryKey = callAvailabilityPersonSettingsQueryKey(userId);
  const query = useQuery({ queryKey, enabled, queryFn: async ({ signal }) => unwrap(await loadCallAvailabilityPersonSettings(deps, userId, signal)) }, client);
  const [problem, setProblem] = useState<CallAvailabilityProblemKey | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current);
  }, []);
  const send = async (shared: boolean, before: CallAvailabilityPersonShare): Promise<void> => {
    const result = await saveCallAvailabilityPersonSettings(deps, userId, shared);
    if (result.ok) {
      setProblem(null);
      return void client.setQueryData<CallAvailabilityPersonShare>(queryKey, result.data);
    }
    const key = callAvailabilityFailure(result);
    setProblem(key);
    if (key !== 'callAvailability.problem.busy') {
      client.setQueryData<CallAvailabilityPersonShare>(queryKey, before);
      return void client.invalidateQueries({ queryKey, exact: true });
    }
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      void send(shared, before);
    }, retryMs);
  };
  const save = async (shared: boolean): Promise<void> => {
    const before = client.getQueryData<CallAvailabilityPersonShare>(queryKey);
    if (before === undefined) return;
    setProblem(null);
    await client.cancelQueries({ queryKey });
    client.setQueryData<CallAvailabilityPersonShare>(queryKey, { shared });
    await send(shared, before);
  };
  return { settings: query.data ?? null, problem, save };
}

export const CallAvailabilityDetailCard = memo(function CallAvailabilityDetailCard({ headline }: { readonly headline: string }) {
  return (
    <div data-call-availability-detail="" role="group" aria-label={headline} className="flex items-center gap-3 px-3 py-3" style={{ minHeight: 44 }}>
      <span style={{ color: 'var(--color-ok)' }}>
        <CallAvailabilityGlyph size={24} />
      </span>
      <span className="text-body font-semibold" style={{ color: SECTION_INK }}>
        {headline}
      </span>
    </div>
  );
});

/** L'état servi d'un Ami et l'interrupteur au lien RÉEL : le corps commun de la fiche et du profil. */
function usePersonCallAvailability(userId: string, language: InterfaceLanguage, deps: CallAvailabilityDeps, client: QueryClient, retryMs: number) {
  const now = useCallAvailabilityClock();
  const state = useCallAvailabilityState(userId, now, client);
  const offered = callAvailabilityOfferedAt(useRealLevel(userId, deps, client));
  const ready = useCallAvailabilityCatalog(language, state !== null || offered);
  const person = usePersonSettings(userId, deps, client, offered, retryMs);
  return { shown: ready && (state !== null || offered), headline: state === null || !ready ? null : callAvailabilityHeadline(state, language), offered, ...person };
}

function PersonBody({ name, language, person }: { readonly name: string; readonly language: InterfaceLanguage; readonly person: ReturnType<typeof usePersonCallAvailability> }) {
  return (
    <>
      {person.headline === null ? null : <CallAvailabilityDetailCard headline={person.headline} />}
      {!person.offered || person.settings === null ? null : (
        <SwitchRow
          label={translateCallAvailability(language, 'callAvailability.share.title')}
          hint={translateCallAvailability(language, 'callAvailability.share.explain', { name })}
          checked={person.settings.shared}
          onChange={(shared) => void person.save(shared)}
          marker="data-call-availability-share"
        />
      )}
      <Problem language={language} problem={person.problem} />
    </>
  );
}

/** La section « Dispo pour un appel » de la fiche d'un DIRECT : l'état servi, et l'interrupteur dès Ami. Ni l'un ni l'autre : rien. */
export function ConversationCallAvailabilitySection({
  userId,
  name,
  language,
  deps = apiDeps,
  client = appQueryClient,
  retryMs = RETRY_MS,
}: { readonly userId: string; readonly name: string; readonly language: InterfaceLanguage } & PanelDeps) {
  const person = usePersonCallAvailability(userId, language, deps, client, retryMs);
  if (!person.shown) return null;
  return (
    <div className="px-4 pb-6" data-conversation-call-availability="">
      <GroupedSection id="conversation-call-availability" title={translateCallAvailability(language, 'callAvailability.title')} icon={<CallAvailabilityGlyph size={18} />}>
        <PersonBody name={name} language={language} person={person} />
      </GroupedSection>
    </div>
  );
}

/** La rangée « Dispo pour un appel » du PROFIL d'un Ami : l'état servi, et l'interrupteur. */
export function ProfileCallAvailabilityRow({
  language,
  person,
  deps = apiDeps,
  client = appQueryClient,
  retryMs = RETRY_MS,
}: {
  readonly language: InterfaceLanguage;
  readonly person: { readonly id: string; readonly username: string; readonly displayName?: string | null };
} & PanelDeps) {
  const state = usePersonCallAvailability(person.id, language, deps, client, retryMs);
  if (!state.shown) return null;
  return (
    <div data-profile-call-availability="" className="grid gap-1 rounded-card" style={{ backgroundColor: 'var(--color-ios-card)' }}>
      <PersonBody name={person.displayName ?? person.username} language={language} person={state} />
    </div>
  );
}

/** Mon statut : relu au montage, servi par le cache d'abord ; la pose et l'extinction, avec leurs retours arrière. */
function useMeCallAvailability(deps: CallAvailabilityDeps, client: QueryClient, timeZone: string) {
  const query = useQuery({ queryKey: CALL_AVAILABILITY_MINE_QUERY_KEY, queryFn: async ({ signal }) => unwrap(await loadMyCallAvailability(deps, signal)) }, client);
  const [problem, setProblem] = useState<CallAvailabilityProblemKey | null>(null);
  const [stopped, setStopped] = useState(false);
  const write = (value: MyCallAvailability | null): void => void client.setQueryData<MyCallAvailability | null>(CALL_AVAILABILITY_MINE_QUERY_KEY, value);
  const begin = (): MyCallAvailability | null => {
    setProblem(null);
    setStopped(false);
    void client.cancelQueries({ queryKey: CALL_AVAILABILITY_MINE_QUERY_KEY });
    return client.getQueryData<MyCallAvailability | null>(CALL_AVAILABILITY_MINE_QUERY_KEY) ?? null;
  };
  const refused = (before: MyCallAvailability | null, result: ApiFailure): void => {
    write(before);
    void client.invalidateQueries({ queryKey: CALL_AVAILABILITY_MINE_QUERY_KEY, exact: true });
    setProblem(callAvailabilityFailure(result));
  };
  const pose = async (duration: CallAvailabilityDuration): Promise<void> => {
    const before = begin();
    write(optimisticCallAvailability({ duration, timeZone, now: Date.now() }));
    const result = await setCallAvailability(deps, { until: duration, timezone: timeZone });
    if (result.ok) return write({ since: result.data.since, until: result.data.availableUntil });
    refused(before, result);
  };
  const stop = async (): Promise<void> => {
    const before = begin();
    write(null);
    const result = await clearCallAvailability(deps);
    if (result.ok) return setStopped(true);
    refused(before, result);
  };
  return { mine: query.data, problem, stopped, pose, stop };
}

const POSES = [
  { duration: 'hour', label: 'callAvailability.hour', spoken: 'callAvailability.hour.label' },
  { duration: 'evening', label: 'callAvailability.evening', spoken: 'callAvailability.evening.label' },
] as const;

const PRESS_BUTTON = 'btn-press inline-flex items-center justify-center gap-2 rounded-chip px-4 text-body font-semibold focus-visible:outline-2 focus-visible:outline-offset-2';

/**
 * « Dispo pour un appel » (`/me`) : « 1 heure », et « Ce soir » seulement s'il finit vraiment à minuit (#21597), puis
 * « Dispo jusqu'à … » et « Plus dispo ».
 */
export function MeCallAvailabilitySection({
  language,
  deps = apiDeps,
  client = appQueryClient,
  timeZone = deviceTimeZone() ?? FALLBACK_TIME_ZONE,
}: { readonly language: InterfaceLanguage; readonly timeZone?: string } & PanelDeps) {
  const ready = useCallAvailabilityCatalog(language);
  const me = useMeCallAvailability(deps, client, timeZone);
  const now = useCallAvailabilityClock();
  if (!ready) return null;
  const mine = liveMyCallAvailability(me.mine, now);
  return (
    <GroupedSection id="me-call-availability" title={translateCallAvailability(language, 'callAvailability.title')} icon={<CallAvailabilityGlyph size={18} />}>
      <div className="grid gap-2 px-3 py-3">
        <p data-call-availability-explain="" className="text-caption" style={{ color: SECTION_INK_2 }}>
          {translateCallAvailability(language, 'callAvailability.explain')}
        </p>
        {mine === null ? (
          <div className="flex flex-wrap gap-2">
            {POSES.filter((pose) => pose.duration === 'hour' || eveningOffered({ timeZone, now })).map((pose) => (
              <button
                key={pose.duration}
                type="button"
                data-call-availability-pose={pose.duration}
                aria-label={translateCallAvailability(language, pose.spoken)}
                onClick={() => void me.pose(pose.duration)}
                className={PRESS_BUTTON}
                style={{ minHeight: 44, backgroundColor: 'var(--color-ok)', color: 'var(--color-ios-ink)', outlineColor: 'var(--accent)' }}
              >
                <CallAvailabilityGlyph size={18} />
                {translateCallAvailability(language, pose.label)}
              </button>
            ))}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span data-call-availability-mine="" className="text-body font-semibold" style={{ color: SECTION_INK }}>
              {myCallAvailabilityText(mine, language)}
            </span>
            <button
              type="button"
              data-call-availability-stop=""
              onClick={() => void me.stop()}
              className={PRESS_BUTTON}
              style={{ minHeight: 44, backgroundColor: 'var(--color-ios-fill)', color: SECTION_INK, outlineColor: 'var(--accent)' }}
            >
              {translateCallAvailability(language, 'callAvailability.stop')}
            </button>
          </div>
        )}
        <span data-call-availability-status="" role="status" aria-live="polite" className="text-caption" style={{ color: SECTION_INK_2 }}>
          {me.stopped && mine === null ? translateCallAvailability(language, 'callAvailability.stopped') : ''}
        </span>
      </div>
      <Problem language={language} problem={me.problem} />
    </GroupedSection>
  );
}
