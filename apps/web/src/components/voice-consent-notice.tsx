import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useStore } from 'zustand/react';

import type { DataSource } from '@/lib/api/config';
import { consentsQueryOptions } from '@/lib/api/consents';
import { apiDeps } from '@/lib/api/deps';
import type { HttpTransport } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { missingVoiceRight, type VoiceRight } from '@/lib/api/voice-rights';
import { isVoiceRightsCatalogLoaded, loadVoiceRightsCatalog, translateVoiceRights } from '@/lib/i18n-voice-rights-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { navigate } from '@/lib/router';
import { settingFocusPath } from '@/lib/view/setting-focus';

import { Glyph } from './glyph';

/**
 * **LA NOTE SOUS MON VOCAL** (#16419) — miroir d'`AudioConsentNotice` (iOS,
 * `ConversationMediaViews.swift`) : sous MES vocaux seulement, quand un droit
 * manque pour qu'ils soient transcrits et traduits (`missingVoiceRight`). Son
 * action ouvre Réglages › Voix sur la rangée qui manque, mise en évidence
 * (`?reglage=<clé>`, `use-setting-focus.ts`).
 *
 * **Jamais un manque deviné** : consentements pas encore lus, illisibles,
 * visiteur ou données de démonstration ⇒ aucune note (le repli d'iOS,
 * `VoiceConsentGate.missing`, rend `false` sur un échec). La lecture est celle
 * du cache persisté de `GET /me/consents`, partagée avec les réglages : une
 * bascule changée là-bas éteint la note ici sans relecture.
 */

export function useVoiceRightsCatalog(language: InterfaceLanguage, wanted = true): boolean {
  const [, setLoaded] = useState<InterfaceLanguage | null>(null);
  useEffect(() => {
    if (!wanted || isVoiceRightsCatalogLoaded(language)) return undefined;
    let live = true;
    loadVoiceRightsCatalog(language).then(
      () => {
        if (live) setLoaded(language);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [language, wanted]);
  return isVoiceRightsCatalogLoaded(language);
}

export function VoiceConsentNoticeView({
  language,
  missing,
  onOpen,
}: {
  readonly language: InterfaceLanguage;
  readonly missing: VoiceRight | null;
  readonly onOpen: (path: string) => void;
}) {
  const ready = useVoiceRightsCatalog(language, missing !== null);
  if (missing === null || !ready) return null;
  return (
    <div
      data-voice-consent-notice
      className="flex items-center gap-2 rounded-chip px-2 py-1.5 text-mini"
      style={{ backgroundColor: 'color-mix(in srgb, var(--accent) 10%, transparent)' }}
    >
      <span aria-hidden="true" className="shrink-0" style={{ color: 'var(--accent)' }}>
        <Glyph name="microphone" size={14} />
      </span>
      <span className="min-w-0 flex-1">{translateVoiceRights(language, 'voiceRights.notice.message')}</span>
      <button
        type="button"
        data-voice-consent-action
        onClick={() => onOpen(settingFocusPath(missing))}
        className="btn-press tap-target-22 shrink-0 rounded-chip px-2 font-semibold"
        style={{ color: 'var(--accent)' }}
      >
        {translateVoiceRights(language, 'voiceRights.notice.action')}
      </button>
    </div>
  );
}

export function VoiceConsentNotice({
  language,
  deps = apiDeps,
}: {
  readonly language: InterfaceLanguage;
  /** INJECTABLE pour les témoins — `apiDeps` par défaut, comme `Attachments.deps`. */
  readonly deps?: { readonly source: DataSource; readonly transport: HttpTransport };
}) {
  const signedIn = useStore(sessionStore, (state) => state.session.status === 'authenticated');
  const enabled = signedIn && deps.source !== 'fixtures';
  const query = useQuery({ ...consentsQueryOptions(deps), enabled }, appQueryClient);
  const missing = enabled ? missingVoiceRight(query.data) : null;
  return <VoiceConsentNoticeView language={language} missing={missing} onOpen={(path) => navigate(path)} />;
}
