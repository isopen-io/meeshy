/**
 * LE SERVICE NE FAIT PLUS PARLER PERSONNE (#24282).
 *
 * L'ancien pipeline copiait chaque message dans Redis avant même de lire l'interrupteur, élisait
 * de vrais membres et publiait sous leur nom. Il n'est plus câblé : l'interrupteur d'administration
 * n'allume désormais que l'agent officiel. Le témoin se lit sur la source du point d'entrée, parce
 * que c'est là, et seulement là, qu'un recâblage ferait repartir l'imitation.
 */
import { readFileSync } from 'fs';
import { resolve } from 'path';

const source = readFileSync(resolve(__dirname, '../../server.ts'), 'utf8');

describe("le point d'entrée ne câble plus l'imitation", () => {
  it('lit bien le point d’entrée réel', () => {
    expect(source).toContain('installInternalGuard(server');
    expect(source).toContain('deliveryRoutes(');
  });

  it.each([
    'ConversationScanner',
    'ReactiveHandler',
    'detectInterpellation',
    'buildAgentGraph',
    'ZmqAgentListener',
    'getControlledUsers',
    'setMessages(',
    '.startPolling(',
    'startProfileRefreshCron',
    'startDailySnapshotCron',
  ])('%s est absent', (wiring) => {
    expect(source).not.toContain(wiring);
  });

  it('l’assistant privé reçoit le fournisseur principal seul, jamais la chaîne de secours', () => {
    expect(source).toContain('assistantRoutes(instance, () => assistantLlm)');
    expect(source).toMatch(/assistantLlm = privateAssistant\(\{[^}]*\bllm: primary \}\)/);
  });

  it('une clé absente n’arrête pas le service : il démarre et le dit', () => {
    expect(source).toMatch(/new LlmRouter\(await startingLlm\(buildLlmFromConfig,/);
  });
});
