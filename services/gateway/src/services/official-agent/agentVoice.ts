import { ROOMS, SERVER_EVENTS, type TypingEvent } from '@meeshy/shared/types/socketio-events';
import { OFFICIAL_AGENT_DISPLAY_NAME, OFFICIAL_AGENT_USERNAME } from '@meeshy/shared/utils/official-agent';
import type { AgentResponsePayload } from '../../socketio/agent-response-bridge';
import { guardedInterval, type TimerErrorLogger } from '../../utils/guarded-timer';
import type { AssistantVoice } from './assistant';

/** Les apps effacent « écrit… » d'elles-mêmes au bout de quelques secondes : on le redit d'ici là. */
const TYPING_REFRESH_MS = 3000;

export type AgentVoiceManager = {
  handleAgentResponse(response: AgentResponsePayload): Promise<string | null>;
  getIO(): { to(room: string): { emit(event: string, payload: TypingEvent): unknown } } | null | undefined;
};

/** L'agent parle par le MÊME pont que ses autres messages (#24282) ; « écrit… » ne va qu'à la personne. */
export function agentVoice({ manager, agentId, logger }: {
  readonly manager: AgentVoiceManager;
  readonly agentId: () => string | null;
  readonly logger: TimerErrorLogger;
}): AssistantVoice {
  const refreshes = new Map<string, NodeJS.Timeout>();

  const emitTyping = (conversationId: string, userId: string, isTyping: boolean): void => {
    const agent = agentId();
    if (!agent) return;
    try {
      manager.getIO()?.to(ROOMS.user(userId)).emit(isTyping ? SERVER_EVENTS.TYPING_START : SERVER_EVENTS.TYPING_STOP, {
        userId: agent, username: OFFICIAL_AGENT_USERNAME, displayName: OFFICIAL_AGENT_DISPLAY_NAME, conversationId, isTyping,
      });
    } catch (error) {
      logger.error('agent voice: typing not shown', error);
    }
  };

  return {
    say: ({ conversationId, content, language }) => {
      const agent = agentId();
      if (!agent) return Promise.resolve(null);
      return manager.handleAgentResponse({
        type: 'agent:response',
        conversationId,
        asUserId: agent,
        content,
        originalLanguage: language,
        messageSource: 'agent',
        metadata: { agentType: 'orchestrator', roleConfidence: 1 },
      });
    },
    typing: ({ conversationId, userId, writing }) => {
      clearInterval(refreshes.get(conversationId));
      refreshes.delete(conversationId);
      emitTyping(conversationId, userId, writing);
      if (!writing) return;
      const refresh = guardedInterval({
        name: 'official-agent-typing', run: () => emitTyping(conversationId, userId, true), everyMs: TYPING_REFRESH_MS, logger,
      });
      refresh.unref?.();
      refreshes.set(conversationId, refresh);
    },
  };
}
