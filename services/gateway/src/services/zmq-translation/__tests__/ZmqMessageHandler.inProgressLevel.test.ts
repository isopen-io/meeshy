/**
 * #26284 — « cette tâche est encore en cours » répond à un renvoi : ce n'est pas
 * une panne, le journal ne la compte pas parmi les erreurs.
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';

const lines: Array<{ level: string; message: string }> = [];
const at = (level: string) => (message: unknown) => { lines.push({ level, message: String(message) }); };

jest.mock('../../../utils/logger-enhanced', () => {
  const sink = { debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error'), trace: at('trace') };
  return { enhancedLogger: { ...sink, child: () => sink } };
});

import { ZmqMessageHandler } from '../ZmqMessageHandler';

const receive = async (errorCode: string) => {
  const handler = new ZmqMessageHandler();
  const errors: unknown[] = [];
  handler.on('translationError', (payload) => { errors.push(payload); });
  await handler.handleMessage(Buffer.from(JSON.stringify({
    type: 'translation_error', taskId: 'tache', messageId: 'message', conversationId: 'fil', error: 'x', errorCode,
  }), 'utf-8'));
  return errors;
};

describe('le niveau de journal d\'une trame translation_error', () => {
  beforeEach(() => { lines.splice(0, lines.length); });

  it('« en cours » est transmis sans ligne d\'erreur', async () => {
    expect(await receive('TRANSLATION_IN_PROGRESS')).toHaveLength(1);
    expect(lines.filter(({ level }) => level === 'error')).toEqual([]);
    expect(lines.some(({ level, message }) => level === 'info' && message.includes('message'))).toBe(true);
  });

  it('un échec reste une erreur', async () => {
    expect(await receive('TRANSLATION_FAILED')).toHaveLength(1);
    expect(lines.filter(({ level }) => level === 'error')).toHaveLength(1);
  });
});
