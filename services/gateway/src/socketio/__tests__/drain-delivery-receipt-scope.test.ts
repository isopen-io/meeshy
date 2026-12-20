/**
 * L'accusé de remise du rejeu nomme les messages RÉELLEMENT livrés (#18614).
 *
 * `_drainPendingMessages` va à de vraies longueurs pour tenir les entrées
 * REFUSÉES hors de `delivered`, sous un invariant ÉCRIT :
 *
 * > « Un accusé affirme “ce message est arrivé chez son destinataire” —
 * > l'affirmer d'un message qu'on vient de refuser de livrer mentirait à son
 * > auteur. »
 *
 * **L'invariant mourait une couche plus bas.** `markMessagesAsReceived` ne
 * recevait que le PLUS RÉCENT id, et appelait `freezeMessageStatus` sans
 * `messageIds` — qui résout alors une PLAGE :
 *
 * ```ts
 * ...(messageIds ? { id: { in: [...messageIds] } }
 *                : { createdAt: { lte: until ?? at, ...(since ? { gt: since } : {}) } }),
 * ```
 *
 * Tout message non supprimé de la conversation créé depuis le curseur
 * précédent recevait donc `deliveredAt` — et l'écriture est **write-once**,
 * donc rien ne la défait. La coche de l'expéditeur passait à « remis » pour un
 * message que le destinataire n'a jamais reçu.
 *
 * ## Deux déclencheurs, et le second n'exige AUCUNE panne
 *
 * 1. une émission qui LÈVE (`dropEntry(…, 'emit-failed')`) — l'entrée sort de
 *    `delivered` et reste dans la fenêtre estampillée ;
 * 2. **le plafond de 500 de la file** (`LTRIM`) : les arrivées évincées
 *    n'entrent JAMAIS dans le drain, et sont pourtant dans la fenêtre. Aucune
 *    panne requise — il suffit d'une absence un peu longue.
 *
 * ## Pourquoi le témoin qui portait ce nom ne gardait rien
 *
 * `n'accuse pas la remise d'une entrée qu'il n'a pas su diffuser`
 * (`MeeshySocketIOManager.test.ts`) **mocke `_emitDeliveryForDrainedMessages`**
 * et n'assert que le tableau qu'on lui passe. Il prouve le FILTRE et n'exerce
 * jamais l'EFFET — c'est la leçon du cycle 122 : « la question n'est pas
 * seulement *élit-il le bon rang ?* mais *qui AFFICHE ce qu'il élit ?* ».
 *
 * **Et ce fichier a d'abord rejoué cette coupure d'un cran plus bas.** Son
 * doc-comment affirmait « traverse la chaîne entière jusqu'au `where` remis à
 * Prisma » alors que ses quatre premiers témoins MOCKENT
 * `markMessagesAsReceived` et n'assertent que les ARGUMENTS — exactement le
 * reproche fait au témoin précédent, une couche plus loin (audit adversarial).
 * La coupure est LÉGITIME pour la question que ces quatre-là posent —
 * *l'appelant nomme-t-il ce qu'il a livré ?* — et le doc-comment, lui, ne
 * l'était pas.
 *
 * **La couture est donc DITE, au lieu d'être niée.** Ce fichier répond à « le
 * drain nomme-t-il ce qu'il a livré ? » ; son voisin
 * (`markMessagesAsReceived-scope.test.ts`) répond à « le service honore-t-il ce
 * qu'on lui nomme ? », en laissant tourner le VRAI service jusqu'au `where`
 * remis à Prisma. Ce qui les relie reste une HYPOTHÈSE — que l'objet passé ici
 * est celui reçu là-bas — et une hypothèse ne tombe jamais.
 *
 * Elle est ÉTROITE (un objet littéral, un paramètre, aucune transformation
 * entre les deux) et elle est nommée ici parce qu'un lot qui reproche une
 * couture à son prédécesseur doit déclarer la sienne. Ce qu'aucun des deux
 * fichiers ne mesure, en revanche, est ce qu'un lecteur VOIT : le statut servi
 * retombe sur le curseur en l'absence d'entrée figée — c'est #18701, et c'est
 * la moitié de la chaîne que ce lot ne ferme pas.
 *
 * ## Et la DIFFUSION de ce périmètre : trois témoins de plus (#20978)
 *
 * Les cinq témoins ci-dessus assertent tous le `messageIds` remis à
 * `markMessagesAsReceived` — le périmètre de l'ÉCRITURE. **Aucun ne regardait
 * `summary`**, et le défaut vivait exactement là : le drain composait son
 * accusé sur place (`getLatestMessageSummary`, le dernier message du fil) et
 * n'émettait qu'UN événement, pendant que les clients appliquent le résumé PAR
 * message. Cinq messages remis, une seule coche qui avance.
 *
 * > **Un témoin de périmètre d'ÉCRITURE n'atteste rien de la DIFFUSION de ce
 * > périmètre.** C'est le reproche de ce fichier à son prédécesseur, rejoué un
 * > cran plus bas et contre lui-même : son doc-comment reconnaissait doubler le
 * > service et n'exercer jamais l'effet, et il a fallu dix-huit mois pour qu'on
 * > demande quel effet.
 *
 * Les trois nouveaux témoins lisent donc le FIL (`receiptSummaries`), jamais
 * les arguments d'un service doublé.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeEach, jest } from '@jest/globals';

import { getIoState } from './helpers/message-new-parity-mocks';

import { MeeshySocketIOManager } from '../MeeshySocketIOManager';
import { makePrisma, makeTranslationService } from './helpers/message-new-parity-fixtures';
import {
  clearPrivacyPreferencesCache,
  loadPrivacyPreferencesCached,
} from '../../services/preferences/privacy-cache';

function oid(seed: string): string {
  const hex = Buffer.from(seed).toString('hex');
  return (hex + '0'.repeat(24)).slice(0, 24);
}

const CONV = oid('conv-receipt');
const M1 = oid('m-one');
const M2 = oid('m-two');

describe('rejeu hors ligne — l’accusé de remise ne nomme que ce qui est parti', () => {
  let manager: any;
  let prisma: any;
  let ioState: ReturnType<typeof getIoState>;

  function queueOf(entries: unknown[]): any {
    return { drain: jest.fn<any>().mockResolvedValue(entries) };
  }

  const entry = (messageId: string) => ({
    payload: { id: messageId, content: `texte ${messageId}`, conversationId: CONV },
    conversationId: CONV,
    messageId,
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    ioState = getIoState();
    ioState.to.mockClear();
    // `clearAllMocks` efface les APPELS, pas les IMPLÉMENTATIONS : sans ce
    // reset, le `mockImplementation` qui fait LEVER l'émission d'un message
    // dans un témoin survit aux suivants, et ils tombent — ou passent — pour
    // une raison qui n'est pas la leur. Mesuré dans ce fichier.
    ioState.toEmit.mockReset();
    ioState.toEmit.mockImplementation(() => undefined);
    ioState.sockets.sockets.clear();
    ioState.sockets.adapter.rooms.clear();

    prisma = makePrisma();
    // Le lecteur est un membre VIVANT, sans plancher : les gates d'autorisation
    // passent et ne sont pas le sujet de ce fichier.
    prisma.participant.findMany = jest.fn(async (args: any) => {
      if (args?.select?.bannedAt !== undefined) {
        return [{
          conversationId: CONV,
          bannedAt: null,
          role: 'admin',
          joinedAt: new Date('2020-01-01T00:00:00Z'),
          shareLinkId: null,
          historyVisibleFrom: null,
          permissions: null,
          anonymousSession: null,
          user: null,
        }];
      }
      return [{ id: oid('p-reader'), userId: 'reader', conversationId: CONV }];
    }) as any;
    prisma.message.findMany = jest.fn(async () => []) as any;
    // Les préférences de trace sont LUES par la diffusion (#25121, fermée sur l'échec) :
    // sans table, le lecteur serait masqué comme sur une panne, ce que ce fichier ne teste pas.
    prisma.userPreferences = { findMany: jest.fn<any>().mockResolvedValue([]) };
    prisma.userPreference = { findMany: jest.fn<any>().mockResolvedValue([]) };

    manager = new MeeshySocketIOManager({} as any, prisma as any, makeTranslationService() as any);
    await manager.initialize();
    // La préférence d'accusé ne gouverne que la DIFFUSION ; l'avancée du
    // curseur et le gel par message ont lieu dans les deux cas (c'est ce que
    // `broadcastReadStatus` documente). On la pose pour que le chemin soit
    // complet et que le témoin ne dépende pas d'un défaut de service.
    manager.privacyPreferencesService.shouldShowReadReceipts = jest.fn(async () => true) as any;
  });

  /**
   * `_emitDeliveryForDrainedMessages` est DÉTACHÉ du drain (`.catch(…)`, jamais
   * `await`) : le rendre synchrone changerait le chemin de production, donc le
   * témoin franchit la phase « check » de la boucle d'événements au lieu de le
   * supposer terminé. Sans cela, l'assertion court avant l'accusé et le témoin
   * passerait — ou tomberait — pour une raison qui n'est pas la sienne.
   */
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 40; i += 1) await new Promise((resolve) => setImmediate(resolve));
  };

  /**
   * Les résumés RÉELLEMENT diffusés, dans l'ordre d'émission — la moitié que ce
   * fichier ne regardait pas (#20978). On lit le fil, pas les arguments d'un
   * service doublé : c'est la seule observation qui distingue « l'écriture nomme
   * N messages » de « l'expéditeur en voit N bouger ».
   *
   * **Il COMPTE les émissions, il ne les dédoublonne pas**, et c'est un
   * correctif de l'audit adversarial du lot : la première rédaction filtrait par
   * identité d'objet, si bien qu'un éventail DUPLIQUÉ — chaque accusé parti deux
   * fois, deux réveils radio par socket — laissait les huit témoins de ce
   * fichier VERTS. Le dédoublonnage s'excusait d'une copie d'acteur qui, sur un
   * `received`, **n'existe pas** : `actorReadSync` y est absent (l'arriéré ne se
   * lit que sur un `read`), donc le motif qu'il justifiait n'était pas là.
   *
   * > Un helper d'observation qui NORMALISE ce qu'il observe aveugle le témoin
   * > qui s'appuie sur lui — et il l'aveugle précisément sur la propriété de
   * > VOLUME, la seule que ce lot change.
   */
  const receiptSummaries = (): any[] =>
    ioState.toEmit.mock.calls
      .filter(([event]: any[]) => event === 'read-status:updated')
      .map(([, payload]: any[]) => payload?.summary);

  /**
   * LE témoin du lot. M1 ne part pas (l'émission lève — le cas pour lequel
   * `dropEntry(…, 'emit-failed')` existe), M2 part. L'accusé ne doit nommer
   * que M2.
   */
  it('n’accuse pas la remise d’un message dont l’émission a LEVÉ', async () => {
    const received = jest.fn<any>().mockResolvedValue(0);
    manager.readStatusService.markMessagesAsReceived = received;
    // `emit` lève pour M1 SEULEMENT : un double qui lève sur tout ne prouverait
    // que la survie à un harnais mort.
    ioState.toEmit.mockImplementation((_event: string, payload: any) => {
      if (payload?.id === M1) throw new Error('adapter down');
      return undefined;
    });
    manager.setDeliveryQueue(queueOf([entry(M1), entry(M2)]));

    await manager._drainPendingMessages('reader', false);
    await flush();

    expect(received).toHaveBeenCalledTimes(1);
    const [, , latest, options] = received.mock.calls[0] as any[];
    expect(latest).toBe(M2);
    expect(options?.messageIds).toEqual([M2]);
  });

  /**
   * Le SECOND déclencheur, et il n'exige aucune panne : la file plafonne à 500
   * entrées (`LTRIM`). Une arrivée évincée n'entre jamais dans le drain — et
   * sous la fenêtre de temps elle était estampillée quand même, parce qu'elle
   * est en base et dans l'intervalle.
   *
   * Ici le drain ne voit que M2 ; M1 existe en base et n'a jamais été remis.
   */
  it('n’accuse que ce que la file a RENDU, même sans aucune panne', async () => {
    const received = jest.fn<any>().mockResolvedValue(0);
    manager.readStatusService.markMessagesAsReceived = received;
    manager.setDeliveryQueue(queueOf([entry(M2)]));

    await manager._drainPendingMessages('reader', false);
    await flush();

    const [, , , options] = received.mock.calls[0] as any[];
    expect(options?.messageIds).toEqual([M2]);
  });

  /** Le cas nominal : tout part, tout est nommé — dans l'ordre du drain. */
  it('nomme TOUS les messages livrés quand rien ne tombe', async () => {
    const received = jest.fn<any>().mockResolvedValue(0);
    manager.readStatusService.markMessagesAsReceived = received;
    manager.setDeliveryQueue(queueOf([entry(M1), entry(M2)]));

    await manager._drainPendingMessages('reader', false);
    await flush();

    const [, , latest, options] = received.mock.calls[0] as any[];
    expect(latest).toBe(M2);
    expect([...(options?.messageIds ?? [])].sort()).toEqual([M1, M2].sort());
  });

  /**
   * Une MUTATION (édition, réaction, épingle) rejouée n'est pas une ARRIVÉE :
   * elle ne doit nommer aucun message dans l'accusé — elle n'attendait aucune
   * coche. C'est le cadrage `announcesMessageArrival`, et il ne doit pas
   * changer en passant des ids.
   */
  it('ne nomme pas une entrée de MUTATION rejouée', async () => {
    const received = jest.fn<any>().mockResolvedValue(0);
    manager.readStatusService.markMessagesAsReceived = received;
    manager.setDeliveryQueue(queueOf([
      { ...entry(M1), eventType: 'edited' },
      entry(M2),
    ]));

    await manager._drainPendingMessages('reader', false);
    await flush();

    const [, , , options] = received.mock.calls[0] as any[];
    expect(options?.messageIds).toEqual([M2]);
  });

  /**
   * F7 — une entrée au `messageId` corrompu ne prive que LUI-MÊME de son gel.
   * `QueuedMessagePayload` sort d'un `JSON.parse(…) as …` NON validé sur des
   * octets vieux de 48 h, et rien ne garde `messageId` sur ce chemin.
   *
   * Le témoin a trouvé une seconde moitié en tombant : la garde posée APRÈS
   * `convLatest.set` laissait l'entrée corrompue devenir le « plus récent » id
   * de sa conversation — `latestMessageId` sortait `undefined` et le `return`
   * qui suit privait d'accusé TOUTES les entrées saines du lot. L'ordre dans la
   * boucle est la garde, pas le filtre seul.
   */
  it('une entrée au messageId corrompu ne prive pas les SAINES de leur accusé', async () => {
    const received = jest.fn<any>().mockResolvedValue(0);
    manager.readStatusService.markMessagesAsReceived = received;
    manager.setDeliveryQueue(queueOf([
      { payload: { id: M2, conversationId: CONV }, conversationId: CONV, messageId: M2 },
      { payload: { conversationId: CONV }, conversationId: CONV, messageId: undefined },
    ]));

    await manager._drainPendingMessages('reader', false);
    await flush();

    expect(received).toHaveBeenCalledTimes(1);
    const [, , , options] = received.mock.calls[0] as any[];
    expect(options?.messageIds).toEqual([M2]);
  });

  /**
   * #20978 — LE témoin du lot : l'écriture est par MESSAGE, la DIFFUSION ne
   * l'était pas.
   *
   * Les cinq témoins ci-dessus assertent tous le `messageIds` remis à
   * `markMessagesAsReceived`, c'est-à-dire le périmètre de l'ÉCRITURE. Aucun ne
   * regarde ce qui PART — et c'est exactement l'espace où le défaut vivait :
   * le drain composait son accusé sur place
   * (`getLatestMessageSummary`, le DERNIER message non supprimé du fil) et
   * n'émettait qu'UN `read-status:updated`, nommant un seul message.
   *
   * Les clients appliquent le résumé PAR message (`findCachedThreadMessage(…,
   * summary.messageId)` côté web) : Bob envoie 5 messages pendant qu'Alice est
   * hors ligne, le drain gèle `deliveredAt` sur les 5, et Bob voit la coche
   * avancer sur le DERNIER seulement. L'état en base est juste ; c'est l'accusé
   * qui ne le dit pas.
   *
   * > **Un témoin de périmètre d'ÉCRITURE n'atteste rien de la DIFFUSION de ce
   * > périmètre.** Les deux moitiés de ce chemin ont été corrigées à dix-huit
   * > mois d'écart et dans l'ordre inverse de #16961 : là l'écriture avait été
   * > supposée par message et ne l'était pas (#20084) ; ici elle l'est, et la
   * > diffusion ne l'a pas suivie.
   */
  it('diffuse UN résumé PAR message remis, chacun nommant le sien', async () => {
    manager.readStatusService.markMessagesAsReceived = jest.fn<any>().mockResolvedValue(0);
    manager.readStatusService.getConversationReadStatuses = jest.fn<any>().mockResolvedValue(
      new Map([
        [M1, { totalMembers: 2, receivedCount: 1, readCount: 0, readByAllAt: null }],
        [M2, { totalMembers: 2, receivedCount: 2, readCount: 0, readByAllAt: null }],
      ]),
    );
    manager.setDeliveryQueue(queueOf([entry(M1), entry(M2)]));

    await manager._drainPendingMessages('reader', false);
    await flush();

    expect(manager.readStatusService.getConversationReadStatuses)
      .toHaveBeenCalledWith(CONV, [M1, M2], null);
    expect(receiptSummaries()).toEqual([
      { messageId: M1, totalMembers: 2, deliveredCount: 1, readCount: 0, readByAllAt: null },
      { messageId: M2, totalMembers: 2, deliveredCount: 2, readCount: 0, readByAllAt: null },
    ]);
  });

  /**
   * L'autre moitié de la décision, et elle n'est pas négociable : sur un verdict
   * de LIVRAISON, l'absence de preuve échoue OUVERT. Une lecture par message qui
   * LÈVE retombe sur l'agrégat — jamais sur le silence, qui priverait
   * l'expéditeur de tout, là où l'agrégat lui sert au moins l'état du fil.
   *
   * Le drain n'a pas à réimplémenter ce repli : il est dans `buildSummaries`
   * (`broadcastReadStatus`), avec ses trois issues. Ce témoin atteste que le
   * drain le CONSOMME.
   */
  it('une lecture par message tombée retombe sur l’agrégat, jamais sur le silence', async () => {
    manager.readStatusService.markMessagesAsReceived = jest.fn<any>().mockResolvedValue(0);
    manager.readStatusService.getConversationReadStatuses = jest
      .fn<any>()
      .mockRejectedValue(new Error('mongo down'));
    manager.readStatusService.getLatestMessageSummary = jest.fn<any>().mockResolvedValue({
      messageId: M2,
      totalMembers: 2,
      deliveredCount: 2,
      readCount: 0,
      readByAllAt: null,
    });
    manager.setDeliveryQueue(queueOf([entry(M1), entry(M2)]));

    await manager._drainPendingMessages('reader', false);
    await flush();

    const summaries = receiptSummaries();
    expect(summaries).toHaveLength(1);
    expect(summaries[0]?.messageId).toBe(M2);
  });

  /**
   * Le VERROU APRÈS SON DÉMÉNAGEMENT — et ce que ce témoin n'atteste PAS.
   *
   * La préférence tait la DIFFUSION, elle n'annule pas l'ENREGISTREMENT. Le
   * drain lisait la préférence lui-même (`getPreferencesForUsers` +
   * `mayBroadcastReceipt`) ; `broadcastReadStatus` interroge
   * `shouldShowReadReceipts`, qui résout la MÊME valeur par le MÊME cache
   * (`getPreferences`, mesuré sur les quatre cas : inscrit, anonyme, rien en
   * base, base tombée). Le doublon est retiré, pas empilé.
   *
   * ⚠️ **Il PASSAIT avant le correctif, et pour une mauvaise raison** (audit
   * adversarial) : le `beforeEach` ayant remplacé le double de
   * `getPreferencesForUsers` par celui de `shouldShowReadReceipts`, l'ancien
   * code lisait `prefMap.get('reader') === undefined`, posait
   * `mayBroadcastReceipt = false`, et ne diffusait RIEN. Il ne distingue donc
   * pas, sur l'arbre d'AVANT, « la garde tait la diffusion » de « la diffusion
   * est cassée ». Sous le code d'APRÈS il a des dents, et c'est ce qu'il garde :
   * neutraliser `if (!shouldShowReadReceipts)` dans l'unité le fait tomber, lui
   * et lui seul. Ce qu'atteste la CORRECTION est le témoin d'au-dessus.
   */
  /**
   * #21008 — ce que le drain PAIE pour lire la préférence, et pourquoi
   * l'atténuation de #20978 a été retirée.
   *
   * Le drain diffuse en parallèle, une fois par conversation avec arriéré, et
   * `broadcastReadStatus` interroge la préférence du lecteur à chaque fois.
   * Sur un cache froid, les K lectures concurrentes payaient K allers-retours
   * pour la MÊME ligne : c'est le *cache stampede*, et #20978 l'avait
   * contourné par un ORDRE — une lecture faite avant l'éventail, son résultat
   * jeté, pour sérialiser les suivantes derrière une seule.
   *
   * La déduplication EN VOL vit maintenant dans le cache partagé
   * (`loadPrivacyPreferencesCached`), donc l'ordre n'a plus rien à sérialiser
   * et il est parti. Ce témoin est ce qui autorise son retrait : il fait courir
   * le VRAI `PrivacyPreferencesService` sur un cache VIDE et compte les
   * requêtes.
   *
   * > **Une défense posée chez un appelant ne protège que cet appelant.** La
   * > même protection dans l'unité partagée couvre les sept appelants de
   * > `loadPrivacyPreferencesCached`, et c'est elle qu'on garde.
   */
  it('le drain ne paie qu’UNE lecture de préférence pour K conversations', async () => {
    // `oid()` TRONQUE à 24 caractères hexadécimaux : « conv-receipt » en fait
    // déjà exactement 24, donc « conv-receipt-b » rendait le MÊME identifiant —
    // les trois conversations n'en étaient qu'une, et le témoin mesurait un
    // drain à une seule diffusion en croyant en mesurer trois.
    const CONV_B = oid('conv-b');
    const CONV_C = oid('conv-c');
    const convs = [CONV, CONV_B, CONV_C];

    clearPrivacyPreferencesCache();

    const documentRead = jest.fn<any>().mockResolvedValue([]);
    prisma.userPreferences = { findMany: documentRead };
    prisma.userPreference = { findMany: jest.fn<any>().mockResolvedValue([]) };
    // Le site d'appel du drain, branché sur le VRAI cache partagé. La COUTURE
    // est ici, et elle est dite : `PrivacyPreferencesService` est DOUBLÉ par le
    // harnais de cette famille (`message-new-parity-mocks`), et son double ne
    // porte même pas `shouldShowReadReceipts` — le vrai service est donc
    // injoignable d'ici. Ce que ce témoin mesure est la CONCURRENCE du drain
    // contre `loadPrivacyPreferencesCached` ; ce qu'il n'atteste pas est que
    // `getPreferences` descende dans ce cache — c'est le témoin « deux
    // instances de PrivacyPreferencesService partagent la même mémoire »
    // (`__tests__/unit/services/preferences/privacy-cache.test.ts`) qui le
    // tient, et le site réel est une seule ligne.
    manager.privacyPreferencesService.shouldShowReadReceipts = (async (
      id: string,
    ): Promise<boolean> => {
      const stored = await loadPrivacyPreferencesCached(prisma as any, [id]);
      return stored.get(id)?.showReadReceipts ?? true;
    }) as any;

    prisma.participant.findMany = jest.fn(async (args: any) => {
      if (args?.select?.bannedAt !== undefined) {
        return convs.map((conversationId) => ({
          conversationId,
          bannedAt: null,
          role: 'admin',
          joinedAt: new Date('2020-01-01T00:00:00Z'),
          shareLinkId: null,
          historyVisibleFrom: null,
          permissions: null,
          anonymousSession: null,
          user: null,
        }));
      }
      return convs.map((conversationId) => ({
        id: oid(`p-reader-${conversationId}`),
        userId: 'reader',
        conversationId,
      }));
    }) as any;

    manager.readStatusService.markMessagesAsReceived = jest.fn<any>().mockResolvedValue(0);
    manager.readStatusService.getConversationReadStatuses = jest.fn<any>().mockResolvedValue(
      new Map([[M1, { totalMembers: 2, receivedCount: 1, readCount: 0, readByAllAt: null }]]),
    );
    manager.setDeliveryQueue(
      queueOf(
        convs.map((conversationId) => ({
          payload: { id: M1, content: 'texte', conversationId },
          conversationId,
          messageId: M1,
        })),
      ),
    );

    await manager._drainPendingMessages('reader', false);
    await flush();

    expect(receiptSummaries()).toHaveLength(convs.length);
    expect(documentRead).toHaveBeenCalledTimes(1);
  });

  it('la préférence tait la diffusion et laisse le gel par message intact', async () => {
    const received = jest.fn<any>().mockResolvedValue(0);
    manager.readStatusService.markMessagesAsReceived = received;
    manager.privacyPreferencesService.shouldShowReadReceipts = jest
      .fn<any>()
      .mockResolvedValue(false);
    manager.setDeliveryQueue(queueOf([entry(M1), entry(M2)]));

    await manager._drainPendingMessages('reader', false);
    await flush();

    const [, , , options] = received.mock.calls[0] as any[];
    expect([...(options?.messageIds ?? [])].sort()).toEqual([M1, M2].sort());
    expect(receiptSummaries()).toEqual([]);
  });

});
