/**
 * **Le budget « 5 par minute et par paire » est celui de la GRAPPE, pas celui
 * d'un processus** (#21078).
 *
 * Mesuré en livrant #21033 : la fenêtre des mentions vivait dans
 * `NotificationService.recentMentions`, une `Map` d'INSTANCE, et celle des
 * réactions dans sa jumelle `recentReactions`, douze lignes plus bas. Trois
 * conséquences, par ordre de coût :
 *
 * 1. **Le plafond était multiplié par le nombre d'instances.** Avec N
 *    passerelles derrière l'équilibreur, une paire obtenait 5·N notifications
 *    par minute — et rien dans le code ne disait N. Les deux autres budgets du
 *    dépôt vivent dans Redis précisément pour cette raison
 *    (`contact-identifier-budget.ts`, `community-addition-budget.ts`).
 * 2. **Un redémarrage remettait tous les compteurs à zéro** : un déploiement
 *    était une fenêtre où le plafond n'existait pas.
 * 3. **L'éviction libérait le seau d'un tiers.** Au-delà de
 *    `MAX_MENTION_MAP_ENTRIES`, la carte supprimait la PREMIÈRE clé INSÉRÉE —
 *    pas la moins récente — si bien qu'un expéditeur qui faisait entrer assez
 *    de paires nouvelles évinçait sa propre entrée saturée.
 *
 * Et le défaut était DOUBLE dans le même processus : le repli
 * `getSharedNotificationService() ?? new NotificationService(prisma)`
 * (`notification-service-registry.ts`) donne un seau neuf à chaque instance de
 * repli — quatre sites de production l'empruntent.
 *
 * **Pourquoi les témoins de #17073 ne pouvaient pas voir ceci.** Ils comptent
 * sur UNE instance, et la propriété qu'ils gardent — « une mention ne consomme
 * qu'un jeton » — est vraie par instance. Le défaut n'apparaît qu'en posant la
 * question à une SECONDE instance, c'est-à-dire en nommant la grappe.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';

jest.mock('@meeshy/shared/prisma/client', () => {
  const actual = jest.requireActual<Record<string, unknown>>('@meeshy/shared/prisma/client');
  const mockPrisma = require('../../../helpers/notification-service-doubles').makeNotificationPrisma();
  return { ...actual, PrismaClient: jest.fn(() => mockPrisma) };
});
jest.mock('../../../../utils/logger', () => require('../../../helpers/notification-service-doubles').makeLoggerModule());
jest.mock('../../../../utils/logger-enhanced', () => require('../../../helpers/notification-service-doubles').makeLoggerEnhancedModule());

import { NotificationService } from '../../../../services/notifications/NotificationService';
import {
  setPairNotificationBudgetRedis,
  resetPairNotificationBudgets,
  consumePairNotificationBudget,
} from '../../../../services/notifications/pair-notification-budget';
import { FakeRedisCounter } from '../../../helpers/fake-redis-counter';
import { PrismaClient } from '@meeshy/shared/prisma/client';

const SENDER = 'sender-1';
const TARGET = 'target-1';

const commonData = {
  senderId: SENDER,
  senderUsername: 'sender',
  messageContent: 'coucou @target',
  conversationId: 'conv-1',
  conversationTitle: 'Groupe',
  messageId: 'msg-1',
  attachments: [] as never[],
};

function buildService() {
  const prisma = new PrismaClient() as never as Record<string, Record<string, jest.Mock>>;
  prisma.notificationPreference!.findUnique!.mockResolvedValue({ mentionEnabled: true, reactionEnabled: true });
  prisma.user!.findUnique!.mockResolvedValue({ username: 'sender', displayName: 'Sender', avatar: null });
  // #19224 — createReactionNotification écarte désormais les comptes partis
  // (withoutDepartedAccounts) ; sans ce mock, user.findMany rend `undefined`,
  // la lecture lève, et la garde fail-closed retient TOUTE réaction, masquant
  // le budget que ce test exerce (TARGET n'est parti dans aucun scénario ici).
  prisma.user!.findMany!.mockResolvedValue([]);
  prisma.conversation!.findUnique!.mockResolvedValue({ id: 'conv-1', title: 'Groupe', type: 'group', avatar: null, participants: [] });
  prisma.notification!.create!.mockImplementation((args: never) =>
    Promise.resolve({ id: 'notif', ...(args as { data: object }).data, isRead: false, createdAt: new Date() }));
  prisma.notification!.findMany!.mockResolvedValue([]);
  return new NotificationService(prisma as never);
}

describe('le budget d’une paire est celui de la GRAPPE (#21078)', () => {
  let redis: FakeRedisCounter;

  beforeEach(() => {
    jest.clearAllMocks();
    redis = new FakeRedisCounter();
    setPairNotificationBudgetRedis(redis as never);
  });

  it('DEUX instances partagent le même seau : la sixième mention est refusée, quelle que soit celle qui la pousse', async () => {
    const premiere = buildService();
    const seconde = buildService();

    const notifier = (service: NotificationService) =>
      service.createMentionNotificationsBatch([TARGET], commonData as never, [TARGET]);

    // Cinq par la PREMIÈRE instance : le seau de la paire est plein.
    const cinq = [];
    for (let i = 0; i < 5; i += 1) cinq.push(await notifier(premiere));
    expect(cinq).toEqual([1, 1, 1, 1, 1]);

    // La sixième par la SECONDE : aujourd'hui elle passe (seau d'instance neuf),
    // et c'est exactement le défaut — « 5 par minute » devenait 5·N.
    await expect(notifier(seconde)).resolves.toBe(0);
  });

  it('le budget des réactions est partagé de même — la jumelle du même défaut', async () => {
    const premiere = buildService();
    const seconde = buildService();

    const reagir = (service: NotificationService) =>
      service.createReactionNotification({
        messageAuthorId: TARGET,
        reactorUserId: SENDER,
        messageId: 'msg-1',
        conversationId: 'conv-1',
        reactionEmoji: '👍',
      });

    for (let i = 0; i < 5; i += 1) expect(await reagir(premiere)).not.toBeNull();

    await expect(reagir(seconde)).resolves.toBeNull();
  });

  it('une fenêtre écoulée rouvre le budget — le plafond est par MINUTE, pas définitif', async () => {
    const service = buildService();
    const notifier = () => service.createMentionNotificationsBatch([TARGET], commonData as never, [TARGET]);

    for (let i = 0; i < 5; i += 1) await notifier();
    expect(await notifier()).toBe(0);

    redis.avancer(61_000);

    expect(await notifier()).toBe(1);
  });

  it('une panne de Redis LAISSE PASSER, et ne jette pas (fail-open)', async () => {
    const enPanne = {
      pipeline: () => ({
        incr: () => undefined,
        incrby: () => undefined,
        pttl: () => undefined,
        exec: async () => { throw new Error('Redis down'); },
      }),
    };
    setPairNotificationBudgetRedis(enPanne as never);
    const service = buildService();

    const resultats = [];
    for (let i = 0; i < 7; i += 1) {
      resultats.push(await service.createMentionNotificationsBatch([TARGET], commonData as never, [TARGET]));
    }

    // Un silence de notification ne se rattrape pas, et l'enjeu n'est pas un
    // secret : c'est le même arbitrage que `contact-identifier-budget.ts`.
    expect(resultats).toEqual([1, 1, 1, 1, 1, 1, 1]);
  });

  it('la QUESTION ne consomme pas : le filtre du lot n’enlève aucun jeton (#17073)', async () => {
    const service = buildService();

    // Deux personnes nommées dans UN message : le filtre pose la question pour
    // chacune, le créateur consomme une fois chacune. Si la question écrivait,
    // chaque paire aurait déjà deux jetons et la troisième mention tomberait.
    await service.createMentionNotificationsBatch([TARGET, 'target-2'], commonData as never, [TARGET, 'target-2']);

    expect(redis.compte(`notif:pair:mention:${SENDER.length}:${SENDER}:${TARGET}`)).toBe(1);
  });

  it('deux paires dont les identifiants se recollent ne partagent PAS un seau', async () => {
    // `('a:b','c')` et `('a','b:c')` donnaient la même clé `a:b:c` : la
    // première paire épuisait le budget de la seconde. Piège armé — aucun
    // appelant de production ne fabrique un tel identifiant — fermé quand même.
    for (let i = 0; i < 5; i += 1) {
      expect(await consumePairNotificationBudget('mention', 'a:b', 'c')).toBe(true);
    }
    expect(await consumePairNotificationBudget('mention', 'a:b', 'c')).toBe(false);

    expect(await consumePairNotificationBudget('mention', 'a', 'b:c')).toBe(true);
  });

  // ── Les deux témoins que l'audit adversarial a prouvés MANQUANTS ────────

  it('la fenêtre est FIXE, pas GLISSANTE : un jeton pris tard ne retient pas la fenêtre suivante', async () => {
    // Le code retiré portait une vraie fenêtre GLISSANTE (un horodatage par
    // jeton, refiltré à chaque question). Le magasin du dépôt pose la durée de
    // vie UNE fois et ne la repousse pas : la fenêtre est FIXE. C'est une
    // relaxation ASSUMÉE — la correction de grappe vaut incomparablement plus,
    // et le dépôt a UN magasin de débit pour ses vingt limiteurs — et ce témoin
    // la gèle pour qu'elle se relise comme une décision, jamais comme une
    // dérive.
    //
    // Le discriminant n'est PAS la frontière nue : à cheval sur deux fenêtres,
    // fixe et glissante rendent le même verdict (les cinq jetons de t0 sont
    // hors des deux). Il faut ÉTALER les débits — c'est le jeton pris TARD qui
    // sépare les deux sémantiques, puisque lui seul appartient encore à la
    // fenêtre glissante d'après.
    for (let i = 0; i < 4; i += 1) {
      expect(await consumePairNotificationBudget('mention', 'a', 'b')).toBe(true);
    }

    redis.avancer(59_000);
    expect(await consumePairNotificationBudget('mention', 'a', 'b')).toBe(true); // le 5e, pris tard
    expect(await consumePairNotificationBudget('mention', 'a', 'b')).toBe(false);

    // t0 + 60 500 : la fenêtre FIXE ouverte à t0 a expiré, donc cinq jetons
    // neufs. Sous une fenêtre GLISSANTE, le 5e débit (t0 + 59 000) serait
    // encore dedans et le cinquième de ces cinq serait refusé.
    redis.avancer(1_500);
    const apres: boolean[] = [];
    for (let i = 0; i < 5; i += 1) apres.push(await consumePairNotificationBudget('mention', 'a', 'b'));
    expect(apres).toEqual([true, true, true, true, true]);
  });

  it('la question lit `remaining` et non `retryAfter` : au seau EXACTEMENT plein, le filtre ne débite rien', async () => {
    // L'affirmation la plus mise en avant du lot — « les deux rendent le même
    // verdict sur le même état » — n'était gardée par AUCUN témoin : la
    // mutation `remaining` → `retryAfter` passait 1 842 témoins au vert.
    //
    // La raison est celle que le dépôt écrit ailleurs : un témoin de RANG
    // s'écrit sur un rang AUTRE que le premier, et celui-ci doit se poser au
    // seul rang où les deux lectures divergent — `count === max`. Sous
    // `retryAfter`, la question répond « ça passe » (car `5 > 5` est faux), le
    // lot appelle le créateur, qui DÉBITE puis refuse : le résultat rendu est
    // `0` dans les deux cas. Le défaut n'est donc visible que sur le COMPTEUR,
    // jamais sur le retour — d'où l'assertion ci-dessous.
    const service = buildService();
    for (let i = 0; i < 5; i += 1) {
      await consumePairNotificationBudget('mention', SENDER, TARGET);
    }

    await service.createMentionNotificationsBatch([TARGET], commonData as never, [TARGET]);

    expect(redis.compte(`notif:pair:mention:${SENDER.length}:${SENDER}:${TARGET}`)).toBe(5);
  });

  afterEach(() => {
    resetPairNotificationBudgets();
  });
});
