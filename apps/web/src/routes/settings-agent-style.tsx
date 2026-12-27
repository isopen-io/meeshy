import { useId, type ReactNode } from 'react';

import { AGENT_REPLY_LENGTHS, AGENT_TONES, type AgentReplyLength, type AgentTone } from '@meeshy/shared/types/agent-assistant-options';
import { SUPPORTED_LANGUAGES } from '@meeshy/shared/utils/languages';

import { GlyphSvg } from '@/components/glyph';
import { SETTINGS_GLYPHS } from '@/components/glyphs-settings';
import { GroupedSection, SECTION_CARD_STYLE, SECTION_INK } from '@/components/grouped-section';
import type { AgentSettings, AgentSettingsPatch } from '@/lib/api/agent-assistant';
import { translateAgent, type PlainAgentKey } from '@/lib/i18n-agent-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { AgentTopicsCard } from '@/routes/settings-agent-topics';

const TONE_LABEL: Readonly<Record<AgentTone, PlainAgentKey>> = {
  friendly: 'agent.tone.friendly',
  direct: 'agent.tone.direct',
  funny: 'agent.tone.funny',
  calm: 'agent.tone.calm',
};

const LENGTH_LABEL: Readonly<Record<AgentReplyLength, PlainAgentKey>> = {
  short: 'agent.length.short',
  medium: 'agent.length.medium',
  long: 'agent.length.long',
};

/** Le contrat de la passerelle ne connaît que les codes à deux lettres. */
const LANGUAGES = SUPPORTED_LANGUAGES.filter(({ code }) => code.length === 2);
const MESSAGE_LANGUAGE = '';

function ChoiceRow({
  label,
  value,
  disabled,
  marker,
  onPick,
  children,
}: {
  readonly label: string;
  readonly value: string;
  readonly disabled: boolean;
  readonly marker: `data-${string}`;
  readonly onPick: (value: string) => void;
  readonly children: ReactNode;
}) {
  const selectId = useId();
  return (
    <div className="flex items-center justify-between gap-3 px-3.5 py-1" style={{ minHeight: 52 }}>
      <label htmlFor={selectId} className="shrink-0 text-body font-medium" style={{ color: SECTION_INK }}>
        {label}
      </label>
      <select
        id={selectId}
        value={value}
        disabled={disabled}
        onChange={(event) => onPick(event.currentTarget.value)}
        className="min-w-0 rounded-chip bg-transparent px-2 text-body focus-visible:outline-2"
        style={{ minHeight: 44, color: SECTION_INK }}
        {...{ [marker]: '' }}
      >
        {children}
      </select>
    </div>
  );
}

const oneOf = <T extends string>(choices: readonly T[], value: string): T | undefined => choices.find((choice) => choice === value);

/** « Sa façon de répondre » (#24284) : aucun réglage n'est obligatoire, chacun part seul, au toucher. */
export function AgentStyleSection({
  language,
  settings,
  disabled,
  onChange,
}: {
  readonly language: InterfaceLanguage;
  readonly settings: AgentSettings;
  readonly disabled: boolean;
  readonly onChange: (patch: AgentSettingsPatch) => void;
}) {
  const title = translateAgent(language, 'agent.style.section');
  const spoken = settings.language;
  return (
    <GroupedSection
      id="settings-agent-style"
      title={title.toLocaleUpperCase(language)}
      icon={<GlyphSvg glyph={SETTINGS_GLYPHS.slidersHorizontal} size={12} />}
      card={false}
    >
      <div className="grid overflow-hidden rounded-card" style={SECTION_CARD_STYLE}>
        <ChoiceRow
          label={translateAgent(language, 'agent.tone.title')}
          value={settings.tone}
          disabled={disabled}
          marker="data-agent-tone"
          onPick={(value) => {
            const tone = oneOf(AGENT_TONES, value);
            if (tone !== undefined) onChange({ tone });
          }}
        >
          {AGENT_TONES.map((tone) => (
            <option key={tone} value={tone}>
              {translateAgent(language, TONE_LABEL[tone])}
            </option>
          ))}
        </ChoiceRow>
        <ChoiceRow
          label={translateAgent(language, 'agent.length.title')}
          value={settings.length}
          disabled={disabled}
          marker="data-agent-length"
          onPick={(value) => {
            const length = oneOf(AGENT_REPLY_LENGTHS, value);
            if (length !== undefined) onChange({ length });
          }}
        >
          {AGENT_REPLY_LENGTHS.map((length) => (
            <option key={length} value={length}>
              {translateAgent(language, LENGTH_LABEL[length])}
            </option>
          ))}
        </ChoiceRow>
        <ChoiceRow
          label={translateAgent(language, 'agent.language.title')}
          value={spoken ?? MESSAGE_LANGUAGE}
          disabled={disabled}
          marker="data-agent-language"
          onPick={(value) => onChange({ language: value === MESSAGE_LANGUAGE ? null : value })}
        >
          <option value={MESSAGE_LANGUAGE}>{translateAgent(language, 'agent.language.message')}</option>
          {spoken === null || LANGUAGES.some(({ code }) => code === spoken) ? null : <option value={spoken}>{spoken}</option>}
          {LANGUAGES.map(({ code, nativeName, name }) => (
            <option key={code} value={code} lang={code}>
              {nativeName ?? name}
            </option>
          ))}
        </ChoiceRow>
      </div>
      <AgentTopicsCard language={language} kind="interests" topics={settings.interests} disabled={disabled} onChange={(interests) => onChange({ interests: [...interests] })} />
      <AgentTopicsCard language={language} kind="avoid" topics={settings.avoid} disabled={disabled} onChange={(avoid) => onChange({ avoid: [...avoid] })} />
    </GroupedSection>
  );
}
