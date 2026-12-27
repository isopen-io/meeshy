import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { AGENT_TOPIC_MAX_LENGTH, readAgentSettings, type AgentSettings } from '@meeshy/shared/types/agent-assistant';
import { declaredAgeClass } from '@meeshy/shared/utils/age';
import { isAgentConsentCurrent } from '@meeshy/shared/utils/agent-consent';
import { MESSAGE_LIMITS } from '../../config/message-limits';
import { guardedTimeout } from '../../utils/guarded-timer';
import { KeyedMutex } from '../../utils/keyed-mutex';
import { RECIPIENT_LANG_SELECT, recipientLanguage } from '../../utils/recipient-language';
import { AgentUnavailableError, type AssistantReplyInput } from '../AgentHttpClient';
import type { AtRestKeyring } from '../messaging/serverAtRest';
import { officialAgentId } from './account';
import { isAgentConversation } from './agentConversation';
import { agentNotice, type AgentNoticeKind } from './agentNotices';
import type { AssistantAvailability } from './assistantAvailability';
import { maskedTurns, readExchange, type ExchangeTurn, type ReadMessage } from './assistantExchange';
import type { AssistantQuota } from './assistantQuota';
import { identityMask, withoutLinks } from './identityMask';
import { namesKnownTo } from './knownNames';

/**
 * L'AGENT RÉPOND EN PRIVÉ (#24284) — d'un message écrit à la réponse publiée.
 *
 * Rien ne part vers le modèle sans un accord en cours pour CE fournisseur et un échange toujours
 * là, relus avant chaque essai et avant de publier, ni sans que les identités aient été
 * masquées : une lecture qui échoue arrête tout. Aucun texte ne se journalise. `answer` ne lève
 * jamais et ne retarde jamais l'envoi du message.
 */
export type AssistantQuestion = { readonly conversationId: string; readonly messageId: string; readonly authorUserId: string };

export type AssistantVoice = {
  /** Publie au nom de l'agent ; rend l'identifiant du message, `null` si rien n'est parti. */
  say(message: { readonly conversationId: string; readonly content: string; readonly language: string }): Promise<string | null>;
  /** « L'agent écrit… » chez la personne. */
  typing(event: { readonly conversationId: string; readonly userId: string; readonly writing: boolean }): void;
};

export type AssistantDeps = {
  readonly prisma: PrismaClient;
  readonly keyring: AtRestKeyring;
  readonly policyVersion: string;
  readonly availability: () => Promise<AssistantAvailability>;
  readonly reply: (input: AssistantReplyInput, signal: AbortSignal) => Promise<{ readonly text: string }>;
  readonly quota: AssistantQuota;
  readonly voice: AssistantVoice;
  /** Vrai la première fois du jour pour cette clé. */
  readonly firstToday: (key: string) => Promise<boolean>;
  readonly report: (message: string, error: unknown) => void;
  readonly now?: () => Date;
  readonly pause?: (ms: number) => Promise<void>;
};

export type OfficialAssistant = {
  answer(question: AssistantQuestion): Promise<void>;
  welcome(input: { readonly conversationId: string; readonly userId: string }): Promise<void>;
  /** La personne a coupé l'agent ou oublié l'échange : l'appel en cours s'arrête. */
  stop(userId: string): void;
  /** Quand plus aucune réponse n'est en route dans cette conversation. */
  settled(conversationId: string): Promise<void>;
};

const RETRY_PAUSE_MS = 1500;
/** Un second essai n'a de sens que si le premier a échoué vite. */
const RETRY_WINDOW_MS = 12_000;

const PERSON_SELECT = {
  ...RECIPIENT_LANG_SELECT,
  birthDate: true,
  isActive: true,
  deactivatedAt: true,
  deletedAt: true,
  aiAgentConsentAt: true,
  aiAgentConsentVersion: true,
  userPreferences: { select: { agent: true } },
} as const;

type Person = { readonly language: string; readonly minor: boolean; readonly consentAt: Date | null; readonly settings: AgentSettings };

type Agreeing = Person & { readonly consentAt: Date };

type Outcome =
  | { readonly kind: 'said'; readonly text: string }
  | { readonly kind: 'refused' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'withdrawn' };

const statusOf = (error: unknown): number | null =>
  error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number' ? error.statusCode : null;

const worthRetrying = (error: unknown): boolean => error instanceof AgentUnavailableError || (statusOf(error) ?? 0) >= 429;

export function officialAssistant(deps: AssistantDeps): OfficialAssistant {
  const { prisma, quota, voice, report } = deps;
  const now = deps.now ?? (() => new Date());
  const pause = deps.pause ?? ((ms: number) => new Promise<void>((resolve) => {
    guardedTimeout({ name: 'official-agent-retry', run: () => resolve(), afterMs: ms, logger: { error: report } });
  }));
  const turns = new KeyedMutex();
  const calls = new Set<{ readonly userId: string; readonly controller: AbortController }>();

  const personOf = async (userId: string, provider: string | null): Promise<Person | null> => {
    const row = await prisma.user.findUnique({ where: { id: userId }, select: PERSON_SELECT });
    if (!row || !row.isActive || row.deactivatedAt || row.deletedAt) return null;
    const agrees = isAgentConsentCurrent(
      { consentedAt: row.aiAgentConsentAt, version: row.aiAgentConsentVersion },
      { policyVersion: deps.policyVersion, provider },
    );
    return {
      language: recipientLanguage(row, 'fr'),
      minor: declaredAgeClass(row.birthDate, now()) !== 'adult',
      consentAt: agrees ? row.aiAgentConsentAt : null,
      settings: readAgentSettings(row.userPreferences?.agent),
    };
  };

  const notify = async (kind: AgentNoticeKind, conversationId: string, language: string): Promise<void> => {
    await voice.say({ conversationId, ...agentNotice(kind, language) });
  };

  const notifyOncePerDay = async (kind: AgentNoticeKind, question: AssistantQuestion, language: string): Promise<void> => {
    if (await deps.firstToday(`agent:assistant:notice:${kind}:${now().toISOString().slice(0, 10)}:${question.authorUserId}`)) {
      await notify(kind, question.conversationId, language);
    }
  };

  const stillWanted = async ({ conversationId, authorUserId }: AssistantQuestion, person: Agreeing, provider: string): Promise<boolean> => {
    const [current, conversation] = await Promise.all([
      personOf(authorUserId, provider),
      prisma.conversation.findUnique({ where: { id: conversationId }, select: { deletedAt: true } }),
    ]);
    return current?.consentAt?.getTime() === person.consentAt.getTime() && conversation !== null && !conversation.deletedAt;
  };

  const callModel = async (input: AssistantReplyInput, signal: AbortSignal, wanted: () => Promise<boolean>): Promise<Outcome> => {
    const startedAt = now().getTime();
    for (const last of [false, true]) {
      if (!(await wanted()) || signal.aborted) return { kind: 'withdrawn' };
      try {
        return { kind: 'said', text: (await deps.reply(input, signal)).text };
      } catch (error) {
        if (signal.aborted) return { kind: 'withdrawn' };
        if (statusOf(error) === 422) return { kind: 'refused' };
        report('agent assistant: no reply from the agent service', error);
        if (last || !worthRetrying(error) || now().getTime() - startedAt > RETRY_WINDOW_MS) return { kind: 'failed' };
        await pause(RETRY_PAUSE_MS);
      }
    }
    return { kind: 'failed' };
  };

  const compose = async (question: AssistantQuestion, person: Agreeing, provider: string, exchange: readonly ReadMessage[]): Promise<Outcome> => {
    const wanted = () => stillWanted(question, person, provider);
    const call = { userId: question.authorUserId, controller: new AbortController() };
    calls.add(call);
    try {
      const mask = identityMask(await namesKnownTo(prisma, question.authorUserId));
      const asked: readonly ExchangeTurn[] = maskedTurns(exchange, mask);
      const topic = (written: string): string => mask.hide(written).slice(0, AGENT_TOPIC_MAX_LENGTH);
      const outcome = await callModel({
        provider,
        turns: asked,
        settings: { ...person.settings, interests: person.settings.interests.map(topic), avoid: person.settings.avoid.map(topic) },
        language: person.language,
        minor: person.minor,
      }, call.controller.signal, wanted);
      if (outcome.kind === 'withdrawn' || !(await wanted()) || call.controller.signal.aborted) return { kind: 'withdrawn' };
      if (outcome.kind !== 'said') return outcome;
      const text = mask.restore(withoutLinks(outcome.text)).trim().slice(0, MESSAGE_LIMITS.MAX_MESSAGE_LENGTH);
      return text.length > 0 ? { kind: 'said', text } : { kind: 'failed' };
    } finally {
      calls.delete(call);
    }
  };

  /** Rend `true` quand la question compte : une vraie réponse, un refus du modèle, ou la personne s'est ravisée. */
  const reply = async (question: AssistantQuestion, person: Agreeing, provider: string, exchange: readonly ReadMessage[], language: string): Promise<boolean> => {
    const { conversationId, authorUserId } = question;
    voice.typing({ conversationId, userId: authorUserId, writing: true });
    const outcome = await compose(question, person, provider, exchange).finally(() => voice.typing({ conversationId, userId: authorUserId, writing: false }));
    if (outcome.kind === 'withdrawn') return true;
    if (outcome.kind === 'refused') {
      await notify('declined', conversationId, person.language);
      return true;
    }
    if (outcome.kind === 'said' && (await voice.say({ conversationId, content: outcome.text, language })) !== null) return true;
    await notify('unavailable', conversationId, person.language);
    return false;
  };

  const handle = async (question: AssistantQuestion): Promise<void> => {
    const { conversationId, authorUserId } = question;
    const availability = await deps.availability();
    if (availability.state === 'off') return;
    const [person, agentId] = await Promise.all([personOf(authorUserId, availability.provider), officialAgentId(prisma)]);
    if (!person || !agentId) return;
    const { consentAt } = person;
    if (!consentAt) return notifyOncePerDay('notActivated', question, person.language);

    const read = await readExchange({ prisma, keyring: deps.keyring }, { conversationId, userId: authorUserId, agentId, since: consentAt }).catch((error: unknown) => {
      report('agent assistant: exchange unreadable, nothing sent', error);
      return null;
    });
    if (!read) return notify('unavailable', conversationId, person.language);
    const rank = read.findIndex((message) => message.id === question.messageId);
    const asked = read[rank];
    if (!asked) return;
    if (asked.text === null) return notify('textOnly', conversationId, person.language);
    if (read.slice(rank + 1).some((message) => !message.byAgent && message.text !== null)) return;
    if (availability.state !== 'ready') return notify('unavailable', conversationId, person.language);
    const taken = await quota.spend(authorUserId);
    if (!taken) return notifyOncePerDay('quotaReached', question, person.language);

    const counted = await reply(question, { ...person, consentAt }, availability.provider, [...read.filter((message) => message !== asked), asked], person.settings.language ?? asked.language).catch((error: unknown) => {
      report('agent assistant: question left unanswered', error);
      return null;
    });
    if (counted === true) return;
    await quota.giveBack(taken);
    if (counted === null) await notify('unavailable', conversationId, person.language);
  };

  return {
    answer: async (question) => {
      try {
        const agentId = await officialAgentId(prisma);
        if (!agentId || agentId === question.authorUserId) return;
        if (!(await isAgentConversation(prisma, question.conversationId))) return;
        await turns.runExclusive(question.conversationId, () => handle(question));
      } catch (error) {
        report('agent assistant: question dropped', error);
      }
    },
    welcome: async ({ conversationId, userId }) => {
      try {
        const person = await personOf(userId, null);
        if (person) await notify('welcome', conversationId, person.language);
      } catch (error) {
        report('agent assistant: welcome not said', error);
      }
    },
    stop: (userId) => {
      calls.forEach((call) => { if (call.userId === userId) call.controller.abort(); });
    },
    settled: (conversationId) => turns.runExclusive(conversationId, async () => undefined),
  };
}
