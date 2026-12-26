import { replayAfterOrphanRepair, type OrphanedSenderReadScope } from './orphanedSenderReplay';
import { repairOrphanedMessageSenders } from './repairOrphanedMessageSenders';

export {
  discoverConversationIdsByMessageIds,
  isOrphanedSenderError,
  type OrphanedSenderReadScope,
} from './orphanedSenderReplay';

/** La lecture, rejouée UNE fois après la réparation de sa portée : la règle est celle de {@link replayAfterOrphanRepair}. */
export async function withOrphanedSenderRepair<T>(scope: OrphanedSenderReadScope, read: () => Promise<T>): Promise<T> {
  return replayAfterOrphanRepair(scope, read, repairOrphanedMessageSenders);
}
