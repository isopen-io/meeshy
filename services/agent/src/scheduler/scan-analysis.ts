import { conversationMayKeepAnalysis } from '@meeshy/shared/utils/conversation-analysis';
import type { ControlledUser, MessageEntry, ToneProfile } from '../graph/state';
import { hasLifetime } from '../memory/message-window';
import type { MongoPersistence, SummaryExtra } from '../memory/mongo-persistence';
import { toneProfileToGlobalFields } from '../memory/profile-merger';
import type { RedisStateManager } from '../memory/redis-state';

/**
 * Ce qu'un scan RANGE de ce qu'il a appris d'une conversation : son résumé, ses
 * sujets, les profils observés. Une conversation à durée de vie n'en garde rien
 * (#26374), et la règle se décide ici pour tout ce qui s'écrit.
 */
export type AnalysisStores = {
  readonly persistence: Pick<MongoPersistence, 'getConversationWithType' | 'upsertSummary' | 'upsertUserRole' | 'upsertGlobalProfile' | 'forgetAnalysis'>;
  readonly stateManager: Pick<RedisStateManager, 'setSummary' | 'setToneProfiles' | 'forgetAnalysis'>;
};

export type ScanAnalysis = {
  readonly conversationId: string;
  readonly messages: readonly MessageEntry[];
  readonly controlledUsers: readonly ControlledUser[];
  readonly summary: string | undefined;
  readonly toneProfiles: Record<string, ToneProfile> | undefined;
  /** Les mesures de conversation que l'observateur a posées dans la trace du scan. */
  readonly observed: Readonly<Record<string, unknown>>;
};

const logFailure = (what: string, conversationId: string) => (err: unknown): void =>
  console.error(`[Scanner] Error ${what} for conv=${conversationId}:`, err);

/**
 * Ce scan peut-il ranger ce qu'il apprend ? Relu au moment d'écrire : la durée de
 * vie a pu être posée pendant que le modèle répondait, et un message garde la
 * sienne après que la conversation a perdu la sienne. Une relecture qui échoue ne
 * range rien.
 */
export async function scanMayKeepAnalysis(
  { persistence }: AnalysisStores,
  { conversationId, messages }: Pick<ScanAnalysis, 'conversationId' | 'messages'>,
): Promise<boolean> {
  if (messages.some(hasLifetime)) return false;
  try {
    return conversationMayKeepAnalysis(await persistence.getConversationWithType(conversationId));
  } catch (err) {
    logFailure('reading the message lifetime', conversationId)(err);
    return false;
  }
}

/** Efface ce qu'un scan d'avant la durée de vie avait rangé ; sans effet quand il n'y a rien. */
export async function forgetStoredAnalysis({ persistence, stateManager }: AnalysisStores, conversationId: string): Promise<void> {
  await Promise.all([
    stateManager.forgetAnalysis(conversationId).catch(logFailure('forgetting the cached analysis', conversationId)),
    persistence.forgetAnalysis(conversationId).catch(logFailure('forgetting the stored analysis', conversationId)),
  ]);
}

const summaryExtraOf = (observed: ScanAnalysis['observed']): SummaryExtra => ({
  healthScore: typeof observed.healthScore === 'number' ? observed.healthScore : undefined,
  engagementLevel: typeof observed.engagementLevel === 'string' ? observed.engagementLevel : undefined,
  conflictLevel: typeof observed.conflictLevel === 'string' ? observed.conflictLevel : undefined,
  dynamique: typeof observed.dynamique === 'string' ? observed.dynamique : undefined,
  dominantEmotions: Array.isArray(observed.dominantEmotions) ? (observed.dominantEmotions as string[]) : undefined,
});

function storeSummary({ persistence }: AnalysisStores, { conversationId, messages, summary, toneProfiles, observed }: ScanAnalysis): void {
  if (!summary) return;
  persistence.upsertSummary(
    conversationId,
    summary,
    Object.values(toneProfiles ?? {}).flatMap((profile) => profile.topicsOfExpertise).slice(0, 20),
    (observed.overallTone as string) ?? 'neutre',
    messages.at(-1)?.id ?? '',
    messages.length,
    summaryExtraOf(observed),
  ).catch(logFailure('persisting summary to MongoDB', conversationId));
}

/**
 * P1.1 : les profils globaux des membres non contrôlés (ce qui permet l'élection).
 * P3.2 : les profils observés des membres contrôlés, quand l'observation a grandi.
 */
function storeProfiles({ persistence }: AnalysisStores, { conversationId, controlledUsers, toneProfiles }: ScanAnalysis): void {
  const analyzedBefore = new Map(controlledUsers.map((user) => [user.userId, user.role.messagesAnalyzed]));
  for (const [userId, profile] of Object.entries(toneProfiles ?? {})) {
    const before = analyzedBefore.get(userId);
    if (before !== undefined) {
      if (profile.messagesAnalyzed > before) {
        persistence.upsertUserRole(conversationId, profile).catch(logFailure(`persisting controlled user profile ${userId}`, conversationId));
      }
    } else if (profile.messagesAnalyzed >= 1) {
      // Lowered from >= 3 to >= 1: keep global profiles fresh even for users who
      // only spoke once recently. The profile-refresh cron then tops them up
      // periodically from the per-conversation roles.
      persistence.upsertGlobalProfile(userId, toneProfileToGlobalFields(profile)).catch(logFailure(`persisting global profile ${userId}`, conversationId));
    }
  }
}

export async function storeScanAnalysis(stores: AnalysisStores, analysis: ScanAnalysis): Promise<void> {
  const { conversationId, summary, toneProfiles } = analysis;
  if (summary) await stores.stateManager.setSummary(conversationId, summary).catch(logFailure('persisting summary', conversationId));
  if (toneProfiles) await stores.stateManager.setToneProfiles(conversationId, toneProfiles).catch(logFailure('persisting tone profiles', conversationId));
  storeSummary(stores, analysis);
  storeProfiles(stores, analysis);
}
