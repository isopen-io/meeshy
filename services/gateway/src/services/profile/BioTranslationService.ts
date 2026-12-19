/**
 * La bio d'une fiche, traduite vers le Prisme d'un lecteur (#19395).
 *
 * Le `messageId` du bus est namespacé `user-bio:<userId>:<hachage>` : le pipeline des
 * messages ne s'en saisit pas (`isMessageTranslationTarget`), et le HACHAGE de la bio
 * traduite voyage avec la demande — la traduction qui revient se range étiquetée de ce
 * qu'elle traduit, et ne sera servie que tant que la bio est inchangée.
 */

import type { FastifyInstance } from 'fastify';
import type { PrismaClient, Prisma } from '@meeshy/shared/prisma/client';
import type { ZmqTranslationClient } from '../zmq-translation/ZmqTranslationClient';
import type { TranslationCompletedEvent } from '../zmq-translation/types';
import { translationTargetId, translationTargetNamespace } from '../zmq-translation/utils/zmq-helpers';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { ZMQSingleton } from '../ZmqSingleton';
import { announceProfileChanged } from '../notifications/profile-changed';
import { getCacheStore } from '../CacheStore';
import { guardedTimeout } from '../../utils/guarded-timer';
import { bioSourceHash } from './bioTranslation';

const log = enhancedLogger.child({ module: 'BioTranslationService' });

const NAMESPACE = 'user-bio';
const LANGUE_VALIDE = /^[a-z]{2,5}$/;

type ZmqTraduction = Pick<ZmqTranslationClient, 'translateToMultipleLanguages' | 'on'>;

/** Le signal sans contenu remis à l'AUTEUR et à ses lecteurs : la fiche se relit par la route. */
export type AnnonceBio = (userId: string) => void;

export type DeclenchementBio = {
  readonly userId: string;
  readonly bio: string;
  readonly source: string;
  readonly targets: readonly string[];
};

export class BioTranslationService {
  private static _shared: BioTranslationService | null = null;

  private constructor(
    private readonly prisma: PrismaClient,
    private readonly zmqClient: ZmqTraduction,
    private annonce: AnnonceBio | null,
  ) {}

  static init(prisma: PrismaClient, zmqClient: ZmqTraduction, annonce: AnnonceBio | null = null): BioTranslationService {
    const instance = new BioTranslationService(prisma, zmqClient, annonce);
    instance.ecouter();
    BioTranslationService._shared = instance;
    return instance;
  }

  /** Le service du processus, sur le client ZMQ partagé ; `null` tant que le translator n'est pas joignable. */
  static maybeShared(prisma: PrismaClient, annonce: AnnonceBio | null = null): BioTranslationService | null {
    const actuel = BioTranslationService._shared;
    if (actuel) {
      if (annonce) actuel.annonce = annonce;
      return actuel;
    }
    const zmqClient = ZMQSingleton.getInstanceSync();
    return zmqClient ? BioTranslationService.init(prisma, zmqClient, annonce) : null;
  }

  async trigger({ userId, bio, source, targets }: DeclenchementBio): Promise<void> {
    if (targets.length === 0) return;
    try {
      await this.zmqClient.translateToMultipleLanguages(
        bio,
        source,
        [...targets],
        translationTargetId(NAMESPACE, `${userId}:${bioSourceHash(bio)}`),
        `user_bio_context:${userId}`,
      );
    } catch (err) {
      log.error('BioTranslation: trigger failed', err, { userId });
    }
  }

  private ecouter(): void {
    this.zmqClient.on('translationCompleted', (event: TranslationCompletedEvent) => {
      const messageId = event.result?.messageId;
      if (!messageId || translationTargetNamespace(messageId) !== NAMESPACE) return;
      const [userId, sourceHash] = messageId.slice(NAMESPACE.length + 1).split(':');
      if (!userId || !/^[a-f0-9]{24}$/.test(userId) || !sourceHash) return;
      this.ranger(userId, sourceHash, event).catch((err) => {
        log.error('BioTranslation: persist failed', err, { userId });
      });
    });
  }

  /** Fusion en PIPELINE : un `$set` pointé sur un champ `null` est refusé par MongoDB sans lever. */
  private async ranger(userId: string, sourceHash: string, event: TranslationCompletedEvent): Promise<void> {
    const { targetLanguage } = event;
    const { translatedText, confidenceScore, translatorModel } = event.result;
    if (!targetLanguage || !LANGUE_VALIDE.test(targetLanguage)) {
      log.warn('BioTranslation: rejected malformed targetLanguage', { userId, targetLanguage });
      return;
    }
    if (typeof translatedText !== 'string' || translatedText.trim() === '') return;

    const traduction = {
      text: translatedText,
      translationModel: translatorModel ?? 'nllb',
      confidenceScore: confidenceScore ?? 1,
      sourceHash,
      createdAt: new Date().toISOString(),
    };

    // La traduction d'une bio que la personne a réécrite pendant le trajet ne se range pas :
    // elle écraserait, dans la même case de langue, la traduction de la bio d'AUJOURD'HUI.
    // L'écriture est conditionnée au TEXTE relu — un changement entre la lecture et l'écriture
    // la laisse sans effet.
    const actuelle = await this.prisma.user.findUnique({ where: { id: userId }, select: { bio: true } });
    if (!actuelle?.bio || bioSourceHash(actuelle.bio) !== sourceHash) return;

    const resultat = await (this.prisma as unknown as {
      $runCommandRaw: (cmd: Prisma.InputJsonObject) => Promise<{ n?: number; writeErrors?: unknown[] }>;
    }).$runCommandRaw({
      update: 'User',
      updates: [{
        q: { _id: { $oid: userId }, bio: actuelle.bio },
        u: [{
          $set: {
            bioTranslations: {
              $mergeObjects: [
                { $ifNull: ['$bioTranslations', {}] },
                { [targetLanguage]: { $literal: traduction } },
              ],
            },
          },
        }],
      }],
    });

    if ((resultat?.writeErrors ?? []).length > 0 || (resultat?.n ?? 0) === 0) {
      log.warn('BioTranslation: nothing written (bio changed or row gone)', { userId, targetLanguage });
      return;
    }
    this.annonce?.(userId);
  }
}

/**
 * Une bio demandée en N langues revient en N traductions, chacune rangée à part : les annoncer une
 * à une ferait recomposer N fois la fiche de chaque lecteur (#24912). La première traduction d'un
 * sujet ouvre une FENÊTRE (verrou `SET NX`, partagé par la grappe) et l'annonce part à sa fin, quand
 * les langues du même envoi sont rangées ; celles qui arrivent dedans n'ajoutent rien. Un verrou
 * injoignable annonce aussitôt, comme avant le regroupement.
 */
export const BIO_ANNOUNCE_WINDOW_S = 3;

export type BioAnnounceDeps = {
  readonly claim: (key: string, ttlSeconds: number) => Promise<boolean>;
  readonly announce: (userId: string) => void;
  readonly later: (run: () => void, ms: number) => void;
};

export function coalescingBioAnnounce(deps: BioAnnounceDeps): AnnonceBio {
  return (userId) => {
    void deps
      .claim(`bio:announce:${userId}`, BIO_ANNOUNCE_WINDOW_S)
      .then((opened) => {
        if (opened) deps.later(() => deps.announce(userId), BIO_ANNOUNCE_WINDOW_S * 1000);
      })
      .catch(() => deps.announce(userId));
  };
}

/** Le service de la passerelle, son annonce branchée sur le signal « fiche modifiée » (#19384), regroupée par sujet. */
export function startBioTranslation(
  fastify: FastifyInstance,
  prisma: PrismaClient = fastify.prisma,
): BioTranslationService | null {
  return BioTranslationService.maybeShared(prisma, coalescingBioAnnounce({
    claim: (key, ttlSeconds) => getCacheStore().setnx(key, '1', ttlSeconds),
    announce: (userId) => {
      void announceProfileChanged(fastify, { userId }).catch(() => undefined);
    },
    later: (run, ms) => {
      guardedTimeout({ name: 'bio-translation-announce', afterMs: ms, logger: log, run }).unref();
    },
  }));
}
