/**
 * LES COMPTEURS DE QUALITÉ (#26319) — par jour, paire de langues, moteur et type de
 * contenu. Ils disent si une paire mérite l'automatique ; ils ne disent jamais qui a
 * demandé, ni quoi. Une écriture en panne se journalise et ne gêne personne.
 */
import { Prisma, type PrismaClient } from '@meeshy/shared/prisma/client';
import type { TranslationFailureCode, TranslationRequest, TranslationTargetKind } from '@meeshy/shared/types/translation-request';
import {
  TRANSLATION_PAIR_COUNTERS,
  UNKNOWN_SOURCE_LANGUAGE,
  translationDelayBucket,
  type TranslationPair,
  type TranslationPairCounter,
  type TranslationPairQuality,
  type TranslationQualityReport,
} from '@meeshy/shared/types/translation-quality';
import type { TranslatableContentKind, TranslationEngine } from '@meeshy/shared/utils/translation-display';
import { normalizeLanguageForDedup } from '@meeshy/shared/utils/language-normalize';
import { withRetry } from '../../utils/write-conflict-retry';

const DAY_MS = 24 * 60 * 60 * 1000;
export const TRANSLATION_QUALITY_RETENTION_DAYS = 365;

const CONTENT_KINDS: Readonly<Record<TranslationTargetKind, TranslatableContentKind>> = {
  message: 'message',
  attachment: 'voice',
  post: 'post',
  'post-media': 'voice',
  'media-caption': 'caption',
  comment: 'comment',
  'story-text': 'story',
};

/** Un refus n'est pas un défaut de la traduction. */
const NOT_THE_ENGINE_FAULT: ReadonlySet<TranslationFailureCode> = new Set(['offline', 'consent-required', 'not-allowed', 'content-gone']);

export type AutomaticAccounts = { readonly targetLanguage: string; readonly accounts: number };

const dayOf = (date: Date): string => date.toISOString().slice(0, 10);
const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

export class TranslationQualityCounters {
  constructor(
    private readonly prisma: Pick<PrismaClient, 'translationPairDay' | 'userPreferences'>,
    private readonly onError: (error: unknown) => void,
    private readonly now: () => Date = () => new Date(),
  ) {}

  settled(request: TranslationRequest): Promise<void> {
    const { state, failure } = request;
    if (state !== 'ready' && state !== 'partial' && state !== 'failed') return Promise.resolve();
    if (failure !== null && NOT_THE_ENGINE_FAULT.has(failure)) return Promise.resolve();
    const delay = Date.parse(request.updatedAt) - Date.parse(request.requestedAt);
    return this.count(
      {
        sourceLanguage: request.sourceLanguage ?? UNKNOWN_SOURCE_LANGUAGE,
        targetLanguage: request.targetLanguage,
        engine: request.engine,
        kind: CONTENT_KINDS[request.target.kind],
      },
      state === 'failed' ? ['requested', state] : ['requested', state, translationDelayBucket(delay)],
    );
  }

  reported({ signal, sourceLanguage, targetLanguage, engine, kind }: TranslationQualityReport): Promise<void> {
    return this.count({ sourceLanguage: sourceLanguage ?? UNKNOWN_SOURCE_LANGUAGE, targetLanguage, engine, kind }, [signal]);
  }

  async pairs(days: number): Promise<TranslationPairQuality[]> {
    const from = dayOf(new Date(this.now().getTime() - (days - 1) * DAY_MS));
    const rows = await this.prisma.translationPairDay.groupBy({
      by: ['sourceLanguage', 'targetLanguage', 'engine', 'kind'],
      where: { day: { gte: from } },
      _sum: Object.fromEntries(TRANSLATION_PAIR_COUNTERS.map((counter) => [counter, true])) as Record<TranslationPairCounter, true>,
    });
    return rows
      .map(({ _sum, sourceLanguage, targetLanguage, engine, kind }) => ({
        sourceLanguage,
        targetLanguage,
        engine: engine as TranslationEngine,
        kind: kind as TranslatableContentKind,
        ...(Object.fromEntries(TRANSLATION_PAIR_COUNTERS.map((counter) => [counter, _sum[counter] ?? 0])) as Record<TranslationPairCounter, number>),
      }))
      .sort((left, right) => right.requested + right.shown - (left.requested + left.shown));
  }

  /** Combien de comptes ont choisi « Traduire automatiquement », par langue. */
  async automaticAccounts(): Promise<AutomaticAccounts[]> {
    const rows = await this.prisma.userPreferences.aggregateRaw({
      pipeline: [
        { $match: { 'application.translationDisplay': 'translated' } },
        { $group: { _id: { $ifNull: ['$application.translationLanguage', UNKNOWN_SOURCE_LANGUAGE] }, accounts: { $sum: 1 } } },
        { $sort: { accounts: -1 } },
      ],
    });
    return (rows as unknown as readonly { readonly _id: string; readonly accounts: number }[]).map(({ _id, accounts }) => ({ targetLanguage: _id, accounts }));
  }

  async forget(): Promise<void> {
    const before = dayOf(new Date(this.now().getTime() - TRANSLATION_QUALITY_RETENTION_DAYS * DAY_MS));
    await this.prisma.translationPairDay.deleteMany({ where: { day: { lt: before } } }).catch(this.onError);
  }

  private async count(pair: TranslationPair, counters: readonly TranslationPairCounter[]): Promise<void> {
    const day = dayOf(this.now());
    const spelled = {
      ...pair,
      sourceLanguage: normalizeLanguageForDedup(pair.sourceLanguage),
      targetLanguage: normalizeLanguageForDedup(pair.targetLanguage),
    };
    // Une même paire, un même jour : tout le monde écrit la même ligne, et MongoDB annule celui qui s'y croise.
    const add = () =>
      withRetry(() =>
        this.prisma.translationPairDay.upsert({
          where: { day_sourceLanguage_targetLanguage_engine_kind: { day, ...spelled } },
          create: { day, ...spelled, ...Object.fromEntries(counters.map((counter) => [counter, 1])) },
          update: Object.fromEntries(counters.map((counter) => [counter, { increment: 1 }])),
        }),
      );
    try {
      // Deux premières écritures du jour se croisent : la perdante trouve la ligne au second essai.
      await add().catch((error: unknown) => (isUniqueViolation(error) ? add() : Promise.reject(error)));
    } catch (error) {
      this.onError(error);
    }
  }
}
