import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';

import { Glyph } from '@/components/glyph';
import type { GlyphName } from '@/components/glyphs';
import { GroupedSection, RowIcon, SECTION_BRAND_INK, SECTION_INK, SECTION_INK_2 } from '@/components/grouped-section';
import { SettingsSwitch } from '@/routes/settings-switch';
import { useVoiceRightsCatalog } from '@/components/voice-consent-notice';
import { consentsQueryOptions, type GrantedConsents } from '@/lib/api/consents';
import { apiDeps } from '@/lib/api/deps';
import { appQueryClient } from '@/lib/api/query-client';
import { effectiveVoiceRights, performVoiceRightEdit, VOICE_RIGHTS, type VoiceRight, type VoiceRightOutcome } from '@/lib/api/voice-rights';
import { translateVoiceRights, type VoiceRightsCatalogKey } from '@/lib/i18n-voice-rights-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { PANEL_PARAM, VOICE_PANEL } from '@/lib/settings/panels';
import { Link } from '@/routes/route-table';
import { loadVoletsPanel } from '@/routes/settings-panel-modules';
import { impact } from '@/lib/view/haptics';
import { Chevron, ROW_CLASS, ROW_STYLE, RowText, SettingsRowsSkeleton } from '@/routes/settings-row-parts';

/**
 * **RÉGLAGES › VOIX** (#16419) — miroir des sections Transcription et Profil
 * vocal de `SettingsView.swift`. Trois bascules, les trois droits de
 * `lib/api/voice-rights.ts` : transcrire ses vocaux, les traduire en audio,
 * cloner sa voix. Chaque bascule porte sa clé en `data-setting`, celle que la
 * note sous un vocal vise (`?reglage=<clé>`, `use-setting-focus.ts`) pour
 * ouvrir les réglages sur la rangée mise en évidence.
 *
 * La vue est PURE (`VoiceSectionView`) ; `VoiceSection` la branche sur la
 * lecture de `GET /me/consents` (cache persisté : rouvrir l'écran peint
 * aussitôt) et sur l'écriture optimiste. Ses libellés vivent hors du catalogue
 * d'interface : la section attend le sien.
 */

export type VoiceRightsView =
  | { readonly kind: 'ready'; readonly granted: GrantedConsents }
  | { readonly kind: 'loading' }
  | { readonly kind: 'error' };

const RIGHT_GLYPH: Readonly<Record<VoiceRight, GlyphName>> = {
  'voice-transcription': 'microphone',
  'voice-translation': 'translate',
  'voice-cloning': 'user',
};

const OUTCOME_KEY: Readonly<Record<Exclude<VoiceRightOutcome['status'], 'saved'>, VoiceRightsCatalogKey>> = {
  offline: 'voiceRights.offline',
  refused: 'voiceRights.refused',
  'age-required': 'voiceRights.ageRequired',
};

const t = (language: InterfaceLanguage, key: VoiceRightsCatalogKey): string => translateVoiceRights(language, key);

function RightRow({
  language,
  right,
  checked,
  disabled,
  onToggle,
}: {
  readonly language: InterfaceLanguage;
  readonly right: VoiceRight;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onToggle: (right: VoiceRight, granted: boolean) => void;
}) {
  const captionId = useId();
  const label = t(language, `voiceRights.right.${right}`);
  return (
    <div className="flex items-center gap-3 px-3.5 py-2.5" style={{ minHeight: 52 }}>
      <RowIcon tint="var(--ios-indigo-300)">
        <Glyph name={RIGHT_GLYPH[right]} size={15} />
      </RowIcon>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="block break-words text-body font-medium" style={{ color: SECTION_INK }}>
          {label}
        </span>
        <span id={captionId} className="text-caption" style={{ color: SECTION_INK_2 }}>
          {t(language, `voiceRights.caption.${right}`)}
        </span>
      </span>
      <SettingsSwitch name={label} checked={checked} disabled={disabled} describedBy={captionId} setting={right} onToggle={(value) => onToggle(right, value)} />
    </div>
  );
}

export function VoiceSectionView({
  language,
  view,
  disabled,
  onToggle,
  onRetry,
}: {
  readonly language: InterfaceLanguage;
  readonly view: VoiceRightsView;
  readonly disabled: boolean;
  readonly onToggle: (right: VoiceRight, granted: boolean) => void;
  readonly onRetry: () => void;
}) {
  if (!useVoiceRightsCatalog(language)) return null;
  const rights = view.kind === 'ready' ? effectiveVoiceRights(view.granted) : null;
  return (
    <GroupedSection id="settings-voice" untitled title={t(language, 'voiceRights.title')} icon={<Glyph name="microphone" size={12} />}>
      <p className="px-3.5 pt-2.5 text-caption" style={{ color: SECTION_INK_2 }}>
        {t(language, 'voiceRights.intro')}
      </p>
      {view.kind === 'loading' ? (
        <SettingsRowsSkeleton count={VOICE_RIGHTS.length} label={t(language, 'voiceRights.loading')} />
      ) : rights === null ? (
        <div className="flex items-center gap-3 px-3.5 py-2.5" style={{ minHeight: 52 }}>
          <span className="min-w-0 flex-1 text-body" style={{ color: SECTION_INK }}>
            {t(language, 'voiceRights.unavailable')}
          </span>
          <button
            type="button"
            data-voice-retry
            onClick={() => {
              impact('light');
              onRetry();
            }}
            className={`btn-press grid shrink-0 place-items-center rounded-chip px-3 text-caption font-semibold focus-visible:outline-2 ${SECTION_BRAND_INK}`}
            style={{ minHeight: 44, outlineColor: 'var(--color-ios-brand)' }}
          >
            {t(language, 'voiceRights.retry')}
          </button>
        </div>
      ) : (
        VOICE_RIGHTS.map(({ key }) => (
          <RightRow key={key} language={language} right={key} checked={rights[key]} disabled={disabled} onToggle={onToggle} />
        ))
      )}
    </GroupedSection>
  );
}

export function VoiceSection({
  language,
  enabled,
  online,
  onNotice,
}: {
  readonly language: InterfaceLanguage;
  readonly enabled: boolean;
  readonly online: boolean;
  readonly onNotice: (text: string) => void;
}) {
  const query = useQuery({ ...consentsQueryOptions(apiDeps), enabled }, appQueryClient);
  if (!enabled) return null;
  const view: VoiceRightsView =
    query.data !== undefined ? { kind: 'ready', granted: query.data } : query.status === 'error' ? { kind: 'error' } : { kind: 'loading' };
  const toggle = (right: VoiceRight, granted: boolean) => {
    void performVoiceRightEdit({
      right,
      granted,
      deps: { transport: apiDeps.transport, queryClient: appQueryClient, isOnline: () => navigator.onLine },
    }).then((outcome) => {
      if (outcome.status !== 'saved') onNotice(t(language, OUTCOME_KEY[outcome.status]));
    });
  };
  return <VoiceSectionView language={language} view={view} disabled={!online} onToggle={toggle} onRetry={() => void query.refetch()} />;
}

export function VoiceEntrySection({ language }: { readonly language: InterfaceLanguage }) {
  if (!useVoiceRightsCatalog(language)) return null;
  const title = t(language, 'voiceRights.title');
  return (
    <GroupedSection id="settings-voice-entry" title={title.toLocaleUpperCase(language)} icon={<Glyph name="microphone" size={12} />}>
      <p className="px-3.5 pt-2.5 text-caption" style={{ color: SECTION_INK_2 }}>
        {t(language, 'voiceRights.orientation')}
      </p>
      <Link to="settings" search={{ [PANEL_PARAM]: VOICE_PANEL }} data-settings-voice onPointerDown={() => void loadVoletsPanel()} className={ROW_CLASS} style={ROW_STYLE}>
        <RowIcon tint="var(--ios-indigo-300)">
          <Glyph name="microphone" size={15} />
        </RowIcon>
        <RowText label={t(language, 'voiceRights.manage')} />
        <Chevron />
      </Link>
    </GroupedSection>
  );
}
