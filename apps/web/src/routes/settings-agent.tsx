import { useQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { GlyphSvg } from '@/components/glyph';
import { SETTINGS_GLYPHS } from '@/components/glyphs-settings';
import { GroupedSection, RowIcon, SECTION_CARD_STYLE, SECTION_INK, SECTION_INK_2 } from '@/components/grouped-section';
import { MeeshyButton } from '@/components/kit/meeshy-button';
import { Sheet } from '@/components/sheet';
import {
  agentQueryOptions,
  changeAgentSettings,
  forgetAgentExchange,
  switchAgent,
  type AgentActionDeps,
  type AgentRefusal,
  type AgentSettingsPatch,
  type AgentState,
} from '@/lib/api/agent-assistant';
import { translateAgent, type PlainAgentKey } from '@/lib/i18n-agent-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useAgentCatalog } from '@/lib/use-agent-catalog';
import { impact } from '@/lib/view/haptics';
import type { AnnouncementTone } from '@/lib/view/use-live-announcer';
import { AgentStyleSection } from '@/routes/settings-agent-style';
import { RowText, SettingsCardsSkeleton } from '@/routes/settings-row-parts';
import { SettingsSwitch } from '@/routes/settings-switch';

/**
 * **RÉGLAGES › AGENT MEESHY** (#24284), miroir d'`AgentSettingsView` (iOS) : ce qu'est l'agent,
 * l'interrupteur, sa façon de répondre, ce qui part et vers qui, « Oublier notre échange ».
 *
 * Trois règles : rien ne part vers l'IA avant un accord LU (allumer ouvre le texte, le refermer ne vaut
 * pas accord) ; couper est immédiat et reste possible même quand l'agent est indisponible ; un réglage
 * n'apparaît que lorsqu'il a un effet, donc agent activé.
 */

const PROVIDERS: Readonly<Record<string, string>> = { anthropic: 'Anthropic', openai: 'OpenAI' };

const providerName = (language: InterfaceLanguage, provider: string | null): string =>
  provider === null || provider === '' ? translateAgent(language, 'agent.provider.unknown') : (PROVIDERS[provider] ?? provider);

const REFUSAL_KEY: Readonly<Record<Exclude<AgentRefusal, 'superseded'>, PlainAgentKey>> = {
  offline: 'agent.error.offline',
  policyChanged: 'agent.error.policyChanged',
  busy: 'agent.error.busy',
  tooMany: 'agent.error.tooMany',
  unavailable: 'agent.error.notActivated',
  failed: 'agent.error.notSaved',
};

/** Ce qui part, vers qui, et comment l'arrêter : les mêmes phrases dans l'accord et dans l'écran. */
function AgentDisclosure({ language, provider }: { readonly language: InterfaceLanguage; readonly provider: string | null }) {
  const lines = [
    translateAgent(language, 'agent.data.sent', { provider: providerName(language, provider) }),
    translateAgent(language, 'agent.data.masked'),
    translateAgent(language, 'agent.data.only'),
    translateAgent(language, 'agent.data.mistakes'),
    translateAgent(language, 'agent.data.withdraw'),
  ];
  return (
    <ul className="grid list-disc gap-2 ps-5 text-body" style={{ color: SECTION_INK }}>
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

function AgentConsentSheet({
  language,
  provider,
  onAccept,
  onCancel,
}: {
  readonly language: InterfaceLanguage;
  readonly provider: string | null;
  readonly onAccept: () => void;
  readonly onCancel: () => void;
}) {
  return (
    <Sheet title={translateAgent(language, 'agent.consent.title')} presentation="centered" bodyAs="div" onClose={onCancel}>
      <div className="grid gap-4 px-4 pb-4" data-agent-consent-sheet>
        <AgentDisclosure language={language} provider={provider} />
        <div className="grid gap-2">
          <MeeshyButton width="fill" title={translateAgent(language, 'agent.consent.accept')} onPress={onAccept} data={{ 'data-agent-consent': 'accept' }} />
          <MeeshyButton kind="text" width="fill" title={translateAgent(language, 'agent.consent.cancel')} onPress={onCancel} data={{ 'data-agent-consent': 'cancel' }} />
        </div>
      </div>
    </Sheet>
  );
}

function AgentSwitchCard({
  language,
  state,
  online,
  canWrite,
  onToggle,
  onWrite,
}: {
  readonly language: InterfaceLanguage;
  readonly state: AgentState;
  readonly online: boolean;
  readonly canWrite: boolean;
  readonly onToggle: (on: boolean) => void;
  readonly onWrite: () => void;
}) {
  const captionId = useId();
  const title = translateAgent(language, 'agent.switch.title');
  return (
    <div className="grid overflow-hidden rounded-card" style={SECTION_CARD_STYLE}>
      <div className="flex items-center gap-3 px-3.5 py-2.5" style={{ minHeight: 52 }}>
        <RowIcon>
          <GlyphSvg glyph={SETTINGS_GLYPHS.sparkle} size={15} />
        </RowIcon>
        <RowText label={title} caption={translateAgent(language, state.granted ? 'agent.switch.on' : 'agent.switch.off')} captionId={captionId} />
        <SettingsSwitch
          name={title}
          checked={state.granted}
          disabled={!online || !(state.available || state.granted)}
          describedBy={captionId}
          setting="agent-switch"
          onToggle={onToggle}
        />
      </div>
      {state.available ? null : (
        <p data-agent-unavailable className="px-3.5 pb-3 text-caption" style={{ color: SECTION_INK_2 }}>
          {translateAgent(language, state.granted ? 'agent.unavailable.on' : 'agent.unavailable.off')}
        </p>
      )}
      {state.granted ? (
        <div className="grid gap-3 px-3.5 pb-3.5">
          <p data-agent-quota className="text-caption" style={{ color: SECTION_INK_2 }}>
            {translateAgent(language, 'agent.quota', { remaining: String(state.quota.remaining), limit: String(state.quota.limit) })}
          </p>
          <MeeshyButton
            width="fill"
            glyph={<GlyphSvg glyph={SETTINGS_GLYPHS.chatText} size={18} />}
            title={translateAgent(language, 'agent.write')}
            disabled={!canWrite}
            onPress={onWrite}
            data={{ 'data-agent-write': '' }}
          />
        </div>
      ) : null}
    </div>
  );
}

function AgentLoadFailure({ language, onRetry }: { readonly language: InterfaceLanguage; readonly onRetry: () => void }) {
  return (
    <div role="alert" className="grid justify-items-start gap-2 rounded-card p-3.5" style={SECTION_CARD_STYLE}>
      <p className="text-body" style={{ color: SECTION_INK }}>
        {translateAgent(language, 'agent.load.failed')}
      </p>
      <MeeshyButton kind="outline" size={44} title={translateAgent(language, 'agent.load.retry')} onPress={onRetry} data={{ 'data-agent-retry': '' }} />
    </div>
  );
}

type AgentSectionProps = {
  readonly language: InterfaceLanguage;
  readonly enabled: boolean;
  readonly online: boolean;
  readonly deps: AgentActionDeps;
  readonly onNotice: (text: string, tone: AnnouncementTone) => void;
  readonly onOpenConversation: (conversationId: string) => void;
};

export function AgentSection(props: AgentSectionProps) {
  const ready = useAgentCatalog(props.language);
  return ready ? <LoadedAgentSection {...props} /> : <SettingsCardsSkeleton label="" marker="data-agent-loading" />;
}

function LoadedAgentSection({ language, enabled, online, deps, onNotice, onOpenConversation }: AgentSectionProps) {
  const query = useQuery({ ...agentQueryOptions(deps), enabled }, deps.queryClient);
  const [consentOpen, setConsentOpen] = useState(false);
  const [forgetOpen, setForgetOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [forgetting, setForgetting] = useState(false);
  const state = query.data;

  const refuse = (key: PlainAgentKey) => onNotice(translateAgent(language, key), 'error');

  const turnOn = async (policyVersion: string): Promise<string | null> => {
    setSwitching(true);
    const outcome = await switchAgent({ granted: true, policyVersion, deps });
    setSwitching(false);
    if (outcome.status === 'saved') return outcome.state.conversationId;
    if (outcome.status === 'superseded') return null;
    refuse(REFUSAL_KEY[outcome.status]);
    if (outcome.status === 'policyChanged') {
      await query.refetch();
      setConsentOpen(true);
    }
    return null;
  };

  const turnOff = async (policyVersion: string) => {
    setSwitching(true);
    const outcome = await switchAgent({ granted: false, policyVersion, deps });
    setSwitching(false);
    if (outcome.status === 'saved' || outcome.status === 'superseded') return;
    refuse(outcome.status === 'offline' ? 'agent.error.offline' : 'agent.error.notTurnedOff');
  };

  const write = async ({ conversationId, policyVersion }: AgentState) => {
    impact('light');
    const opened = conversationId ?? (await turnOn(policyVersion));
    if (opened !== null) onOpenConversation(opened);
  };

  const change = async (patch: AgentSettingsPatch) => {
    const outcome = await changeAgentSettings({ patch, deps });
    if (outcome.status !== 'saved' && outcome.status !== 'superseded') {
      refuse(outcome.status === 'unavailable' ? 'agent.error.notSaved' : REFUSAL_KEY[outcome.status]);
    }
  };

  const forget = async () => {
    setForgetOpen(false);
    setForgetting(true);
    const outcome = await forgetAgentExchange(deps);
    setForgetting(false);
    if (outcome.status === 'superseded') return;
    if (outcome.status === 'saved') return onNotice(translateAgent(language, 'agent.forget.done'), 'neutral');
    refuse(outcome.status === 'offline' ? 'agent.error.offline' : 'agent.error.notForgotten');
  };

  if (state === undefined) {
    return query.status === 'error' ? (
      <AgentLoadFailure language={language} onRetry={() => void query.refetch()} />
    ) : (
      <SettingsCardsSkeleton label={translateAgent(language, 'agent.title')} marker="data-agent-loading" />
    );
  }

  return (
    <>
      <p className="px-1 text-body" style={{ color: SECTION_INK_2 }}>
        {translateAgent(language, 'agent.intro')}
      </p>
      <AgentSwitchCard
        language={language}
        state={state}
        online={online}
        canWrite={!switching && !forgetting && (online || state.conversationId !== null)}
        onToggle={(on) => (on ? setConsentOpen(true) : void turnOff(state.policyVersion))}
        onWrite={() => void write(state)}
      />
      {state.granted ? <AgentStyleSection language={language} settings={state.settings} disabled={!online} onChange={(patch) => void change(patch)} /> : null}
      <GroupedSection
        id="settings-agent-data"
        title={translateAgent(language, 'agent.data.section').toLocaleUpperCase(language)}
        icon={<GlyphSvg glyph={SETTINGS_GLYPHS.handPalm} size={12} />}
      >
        <div className="p-3.5">
          <AgentDisclosure language={language} provider={state.provider} />
        </div>
      </GroupedSection>
      {state.conversationId === null ? null : (
        <MeeshyButton
          kind="danger"
          width="fill"
          title={translateAgent(language, 'agent.forget.action')}
          disabled={!online}
          isPending={forgetting}
          onPress={() => setForgetOpen(true)}
          data={{ 'data-agent-forget': '' }}
        />
      )}
      {consentOpen ? (
        <AgentConsentSheet
          language={language}
          provider={state.provider}
          onAccept={() => {
            setConsentOpen(false);
            void turnOn(state.policyVersion);
          }}
          onCancel={() => setConsentOpen(false)}
        />
      ) : null}
      {forgetOpen ? (
        <ConfirmDialog
          name="agent-forget"
          title={translateAgent(language, 'agent.forget.title')}
          body={translateAgent(language, 'agent.forget.message')}
          cancelLabel={translateAgent(language, 'agent.forget.cancel')}
          confirmLabel={translateAgent(language, 'agent.forget.confirm')}
          tone="destructive"
          onConfirm={() => void forget()}
          onCancel={() => setForgetOpen(false)}
        />
      ) : null}
    </>
  );
}
