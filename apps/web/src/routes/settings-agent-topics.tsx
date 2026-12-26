import { useId, useState } from 'react';

import { AGENT_TOPICS_MAX } from '@meeshy/shared/types/agent-assistant-options';

import { Glyph } from '@/components/glyph';
import { SECTION_CARD_STYLE, SECTION_INK, SECTION_INK_2 } from '@/components/grouped-section';
import { translateAgent } from '@/lib/i18n-agent-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { withAgentTopic } from '@/lib/settings/agent-topics';
import { impact } from '@/lib/view/haptics';

const ROUND_BUTTON_STYLE = { width: 44, height: 44, outlineColor: 'var(--color-ios-brand)' } as const;

/**
 * Une liste de sujets de l'agent (#24284), miroir d'`AgentTopicsCard` (iOS) : ce qui est écrit, une croix
 * pour retirer, un champ pour ajouter. Un sujet que la passerelle refuserait ne part pas ; la règle
 * s'affiche au moment de l'ajouter, jamais pendant la frappe.
 */
export function AgentTopicsCard({
  language,
  kind,
  topics,
  disabled,
  onChange,
}: {
  readonly language: InterfaceLanguage;
  readonly kind: 'interests' | 'avoid';
  readonly topics: readonly string[];
  readonly disabled: boolean;
  readonly onChange: (topics: readonly string[]) => void;
}) {
  const fieldId = useId();
  const ruleId = useId();
  const [draft, setDraft] = useState('');
  const [refused, setRefused] = useState(false);
  const title = translateAgent(language, `agent.${kind}.title`);
  const full = topics.length >= AGENT_TOPICS_MAX;

  const add = () => {
    const extended = withAgentTopic(topics, draft);
    setRefused(extended === null);
    if (extended === null) return;
    setDraft('');
    onChange(extended);
  };

  return (
    <div className="grid overflow-hidden rounded-card" style={SECTION_CARD_STYLE} data-agent-topics={kind}>
      {full ? (
        <p className="px-3.5 pt-3 text-body font-medium" style={{ color: SECTION_INK }}>
          {title}
        </p>
      ) : (
        <label htmlFor={fieldId} className="px-3.5 pt-3 text-body font-medium" style={{ color: SECTION_INK }}>
          {title}
        </label>
      )}
      {topics.length === 0 ? null : (
        <ul className="grid">
          {topics.map((topic) => (
            <li key={topic} className="flex items-center gap-2 ps-3.5 pe-1.5">
              <span dir="auto" className="min-w-0 flex-1 break-words text-body" style={{ color: SECTION_INK }}>
                {topic}
              </span>
              <button
                type="button"
                aria-label={translateAgent(language, 'agent.topic.remove', { topic })}
                disabled={disabled}
                onClick={() => {
                  impact('light');
                  onChange(topics.filter((known) => known !== topic));
                }}
                className="btn-press grid shrink-0 place-items-center rounded-chip focus-visible:outline-2 disabled:opacity-40"
                style={{ ...ROUND_BUTTON_STYLE, color: SECTION_INK_2 }}
              >
                <Glyph name="x" size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {full ? (
        <p className="px-3.5 pb-3 text-caption" style={{ color: SECTION_INK_2 }}>
          {translateAgent(language, 'agent.topic.limits')}
        </p>
      ) : (
        <form
          noValidate
          className="flex items-center gap-2 ps-3.5 pe-1.5 pb-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            add();
          }}
        >
          <input
            id={fieldId}
            type="text"
            dir="auto"
            enterKeyHint="done"
            value={draft}
            placeholder={translateAgent(language, `agent.${kind}.placeholder`)}
            disabled={disabled}
            {...(refused ? { 'aria-invalid': true, 'aria-describedby': ruleId } : {})}
            onInput={(event) => {
              setDraft(event.currentTarget.value);
              setRefused(false);
            }}
            onChange={() => undefined}
            className="min-w-0 flex-1 bg-transparent text-body focus-visible:outline-2"
            style={{ minHeight: 44, color: SECTION_INK, outlineColor: 'var(--color-ios-brand)' }}
          />
          <button
            type="submit"
            data-agent-topic-add
            aria-label={`${translateAgent(language, 'agent.topic.add')} — ${title}`}
            disabled={disabled || draft.trim() === ''}
            className="btn-press grid shrink-0 place-items-center rounded-chip focus-visible:outline-2 disabled:opacity-40"
            style={{ ...ROUND_BUTTON_STYLE, color: 'var(--color-ios-brand)' }}
          >
            <Glyph name="plus" size={18} />
          </button>
        </form>
      )}
      {refused ? (
        <p id={ruleId} data-agent-topic-rule role="alert" className="px-3.5 pb-3 text-caption" style={{ color: 'var(--color-error)' }}>
          {translateAgent(language, 'agent.topic.limits')}
        </p>
      ) : null}
    </div>
  );
}
