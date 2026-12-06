/**
 * #21945 — « un rejeu au même `clientMessageId` ne consomme pas de budget
 * d'envoi ». Aucun témoin du dépôt ne l'énonçait, dans aucun sens.
 *
 * Les témoins tournent contre le VRAI `SocketRateLimiter` — pas un double. Ce
 * qu'on garde ici est une propriété de COMPTE sur deux seaux et trois fenêtres :
 * un double qui rend ce qu'on lui dit ne peut pas la voir (§ « un témoin de
 * VALEUR n'atteste une clause que si son double la LIT »).
 */
import { SOCKET_RATE_LIMITS, SocketRateLimiter } from '../../../utils/socket-rate-limiter';
import {
  giveBackMessageSendBudgetOnReplay,
  spendMessageSendBudget,
  type UndoableMessageSendBudget,
} from '../message-send-budget';

const ACTOR = 'user_a';
const CONVERSATION = 'conv_1';

const spend = (limiter: SocketRateLimiter, conversationId = CONVERSATION) =>
  spendMessageSendBudget({ limiter, actorKey: ACTOR, conversationId });

const freshLimiter = (): SocketRateLimiter => new SocketRateLimiter();

describe('spendMessageSendBudget — le débit d\'envoi et son rendu (#21945)', () => {
  let limiter: SocketRateLimiter;

  beforeEach(() => {
    limiter = freshLimiter();
  });

  afterEach(() => {
    limiter.destroy();
  });

  it('un envoi nominal passe et dépense un jeton sur CHACUN des deux seaux', async () => {
    const budget = await spend(limiter);

    expect(budget.refusal).toBeNull();
    expect((await limiter.getRateLimitInfo(ACTOR, SOCKET_RATE_LIMITS.MESSAGE_SEND)).count).toBe(1);
    expect(
      (await limiter.getRateLimitInfo(`${ACTOR}:${CONVERSATION}`, SOCKET_RATE_LIMITS.MESSAGE_SEND_PER_CONVERSATION)).count
    ).toBe(1);
  });

  it('UN REJEU REND LES DEUX JETONS : le message NEUF qui suit passe encore', async () => {
    const conversationBudget = SOCKET_RATE_LIMITS.MESSAGE_SEND_PER_CONVERSATION.maxRequests;

    // Le scénario de l'issue : chaque envoi est rejoué une fois (ack perdu,
    // repli REST, puis réémission socket au MÊME clientMessageId). La ligne
    // existe déjà : le serveur n'écrit rien.
    for (let i = 0; i < conversationBudget / 2; i++) {
      const first = await spend(limiter);
      expect(first.refusal).toBeNull();
      const replay = await spend(limiter);
      expect(replay.refusal).toBeNull();
      await replay.rendre();
    }

    // Avant #21945, la fenêtre de la conversation était pleine ici (10 jetons
    // pour 5 messages) et ce message-ci — NEUF — était refusé.
    const neuf = await spend(limiter);
    expect(neuf.refusal).toBeNull();
  });

  it('le rendu est BORNÉ par l\'allocation de rejeu : au-delà, le jeton reste dépensé', async () => {
    const allowance = SOCKET_RATE_LIMITS.MESSAGE_SEND_REPLAY.maxRequests;

    for (let i = 0; i < allowance; i++) {
      const replay = await spend(limiter, `conv_${i}`);
      await replay.rendre();
    }

    // SOUS l'allocation, les `allowance` rejeux ont TOUS été rendus : le seau
    // d'envoi est revenu à zéro. L'assertion est ABSOLUE — la même, écrite en
    // relatif (`countAfterAllowance + 1`), passait aussi bien sans aucun rendu.
    expect((await limiter.getRateLimitInfo(ACTOR, SOCKET_RATE_LIMITS.MESSAGE_SEND)).count).toBe(0);

    const beyond = await spend(limiter, 'conv_beyond');
    await beyond.rendre();

    // Le jeton de CE rejeu-là n'est pas rendu : un rejeu au-delà de
    // l'allocation paie comme tout envoi.
    expect((await limiter.getRateLimitInfo(ACTOR, SOCKET_RATE_LIMITS.MESSAGE_SEND)).count).toBe(1);
  });

  it('un rendu appelé DEUX fois ne rend qu\'une fois', async () => {
    const first = await spend(limiter);
    expect(first.refusal).toBeNull();
    const replay = await spend(limiter);

    await replay.rendre();
    await replay.rendre();

    expect((await limiter.getRateLimitInfo(ACTOR, SOCKET_RATE_LIMITS.MESSAGE_SEND)).count).toBe(1);
  });

  it('une fenêtre ROULÉE ne reçoit pas le jeton d\'une fenêtre précédente', async () => {
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now');
    clock.mockReturnValue(now);

    const replay = await spend(limiter);
    expect(replay.refusal).toBeNull();

    clock.mockReturnValue(now + SOCKET_RATE_LIMITS.MESSAGE_SEND.windowMs + 1);
    const afterRollover = await spend(limiter);
    expect(afterRollover.refusal).toBeNull();
    expect((await limiter.getRateLimitInfo(ACTOR, SOCKET_RATE_LIMITS.MESSAGE_SEND)).count).toBe(1);

    await replay.rendre();

    // Le jeton de la fenêtre d'avant n'existe plus : le rendre créditerait
    // gratuitement une fenêtre qui n'a jamais été chargée (#20795 — un débit
    // que le magasin n'a pas compté ne se rend jamais).
    expect((await limiter.getRateLimitInfo(ACTOR, SOCKET_RATE_LIMITS.MESSAGE_SEND)).count).toBe(1);

    clock.mockRestore();
  });

  it('un refus de COMPTE nomme son scope, son décompte, et ne rend rien', async () => {
    for (let i = 0; i < SOCKET_RATE_LIMITS.MESSAGE_SEND.maxRequests; i++) {
      await spend(limiter, `conv_${i}`);
    }

    const refused = await spend(limiter, 'conv_last');

    expect(refused.refusal).toEqual({ scope: 'account', resetInMs: expect.any(Number) });
    expect(refused.refusal?.resetInMs).toBeGreaterThan(0);

    const before = (await limiter.getRateLimitInfo(ACTOR, SOCKET_RATE_LIMITS.MESSAGE_SEND)).count;
    await refused.rendre();
    expect((await limiter.getRateLimitInfo(ACTOR, SOCKET_RATE_LIMITS.MESSAGE_SEND)).count).toBe(before);
  });

  it('un refus de CONVERSATION nomme son scope — et le jeton de COMPTE reste dépensé', async () => {
    for (let i = 0; i < SOCKET_RATE_LIMITS.MESSAGE_SEND_PER_CONVERSATION.maxRequests; i++) {
      await spend(limiter);
    }

    const refused = await spend(limiter);

    expect(refused.refusal?.scope).toBe('conversation');
    // DÉCISION : une rafale refusée par le seau de conversation paie quand même
    // son jeton de compte — comme tout geste refusé (#20795). Ce lot ne rend
    // que ce qu'un REJEU a payé, jamais ce qu'un refus a coûté.
    expect((await limiter.getRateLimitInfo(ACTOR, SOCKET_RATE_LIMITS.MESSAGE_SEND)).count).toBe(
      SOCKET_RATE_LIMITS.MESSAGE_SEND_PER_CONVERSATION.maxRequests + 1
    );
  });

  it('le seau de conversation est bien SÉPARÉ par conversation', async () => {
    const replay = await spend(limiter, 'conv_x');
    await replay.rendre();

    expect((await limiter.getRateLimitInfo(`${ACTOR}:conv_x`, SOCKET_RATE_LIMITS.MESSAGE_SEND_PER_CONVERSATION)).count).toBe(0);
    expect((await limiter.getRateLimitInfo(`${ACTOR}:conv_y`, SOCKET_RATE_LIMITS.MESSAGE_SEND_PER_CONVERSATION)).count).toBe(0);
  });
});

describe('giveBackMessageSendBudgetOnReplay — le rendu ne remonte jamais (#21945)', () => {
  const replay = { success: true, data: { isDuplicate: true } };

  it('un rendu qui LÈVE est avalé : l\'appelant a déjà accusé le message', async () => {
    const budget: UndoableMessageSendBudget = {
      refusal: null,
      rendre: async () => {
        throw new Error('magasin indisponible');
      },
    };

    await expect(giveBackMessageSendBudgetOnReplay(budget, replay)).resolves.toBeUndefined();
  });

  it('un rendu qui passe est bien appelé — l\'avalement ne masque pas l\'absence d\'appel', async () => {
    let called = 0;
    const budget: UndoableMessageSendBudget = {
      refusal: null,
      rendre: async () => {
        called += 1;
      },
    };

    await giveBackMessageSendBudgetOnReplay(budget, replay);

    expect(called).toBe(1);
  });
});
