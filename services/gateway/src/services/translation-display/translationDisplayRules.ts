/**
 * LES PAIRES TRADUITES PAR DÉFAUT — lues en base, servies depuis la mémoire (#26312).
 *
 * Même forme que `EngagementScaleService` : une ligne singleton, 30 s de mémoire,
 * invalidée par l'écriture d'administration. Fail-closed vers AUCUNE règle, donc
 * vers l'original : une ligne absente, illisible ou une lecture qui lève ne rend
 * jamais une paire automatique.
 */
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import {
  parseTranslationDefaultRules,
  type TranslationDisplayConfigDocument,
} from '@meeshy/shared/types/translation-display-config';
import type { TranslationDefaultRule } from '@meeshy/shared/utils/translation-display';
import { enhancedLogger } from '../../utils/logger-enhanced';

const warn = (message: string, context?: { readonly error: string }) =>
  enhancedLogger.child({ module: 'TranslationDisplayRules' }).warn(message, context);

export const TRANSLATION_DISPLAY_CONFIG_KEY = 'default';
export const TRANSLATION_DISPLAY_TTL_MS = 30 * 1000;

type ConfigClient = Pick<PrismaClient, 'translationDisplayConfig'>;
type ConfigRow = { readonly rules: unknown; readonly updatedAt: Date };

const NO_RULES: TranslationDisplayConfigDocument = { defaultRules: [], updatedAt: null };

const documentFromRow = (row: ConfigRow | null): TranslationDisplayConfigDocument => {
  if (!row) return NO_RULES;
  const defaultRules = parseTranslationDefaultRules(row.rules);
  if (!defaultRules) {
    warn('TranslationDisplayConfig row is unreadable: serving originals');
    return NO_RULES;
  }
  return { defaultRules, updatedAt: row.updatedAt.toISOString() };
};

export class TranslationDisplayRules {
  private cached: { readonly document: TranslationDisplayConfigDocument; readonly expiresAt: number } | null = null;

  constructor(
    private readonly prisma: ConfigClient,
    private readonly options: { readonly ttlMs?: number; readonly now?: () => number } = {},
  ) {}

  async current(): Promise<readonly TranslationDefaultRule[]> {
    return (await this.document()).defaultRules;
  }

  async document(): Promise<TranslationDisplayConfigDocument> {
    const now = this.options.now?.() ?? Date.now();
    if (this.cached && this.cached.expiresAt > now) return this.cached.document;
    const document = await this.read();
    this.cached = { document, expiresAt: now + (this.options.ttlMs ?? TRANSLATION_DISPLAY_TTL_MS) };
    return document;
  }

  private async read(): Promise<TranslationDisplayConfigDocument> {
    try {
      return documentFromRow(
        await this.prisma.translationDisplayConfig.findUnique({
          where: { key: TRANSLATION_DISPLAY_CONFIG_KEY },
          select: { rules: true, updatedAt: true },
        }),
      );
    } catch (error) {
      warn('TranslationDisplayConfig read failed: serving originals', {
        error: error instanceof Error ? error.message : String(error),
      });
      return NO_RULES;
    }
  }

  async write(rules: readonly TranslationDefaultRule[], updatedById: string): Promise<TranslationDisplayConfigDocument> {
    const stored: Prisma.InputJsonArray = rules.map((rule) => ({ ...rule }));
    const row = await this.prisma.translationDisplayConfig.upsert({
      where: { key: TRANSLATION_DISPLAY_CONFIG_KEY },
      create: { key: TRANSLATION_DISPLAY_CONFIG_KEY, rules: stored, updatedById },
      update: { rules: stored, updatedById },
      select: { rules: true, updatedAt: true },
    });
    this.invalidate();
    return documentFromRow(row);
  }

  invalidate(): void {
    this.cached = null;
  }
}

const byClient = new WeakMap<object, TranslationDisplayRules>();

/** L'instance partagée par les notifications, la route des clients et celle de l'administration. */
export function translationDisplayRulesFor(prisma: ConfigClient): TranslationDisplayRules {
  const existing = byClient.get(prisma);
  if (existing) return existing;
  const created = new TranslationDisplayRules(prisma);
  byClient.set(prisma, created);
  return created;
}
