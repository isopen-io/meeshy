import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';
import { matchesMongoWhere, type MongoDocument } from '../../helpers/mongo-where';

export const EPHEMERAL_TEST_FLAG = MESSAGE_EFFECT_FLAGS.EPHEMERAL;

type RawDate = { readonly $date: string };
type RawStart = {
  readonly q: { readonly _id: { readonly $in: ReadonlyArray<{ readonly $oid: string }> }; readonly lifetimeStartedAt: null; readonly lifetimeEndsAt: { readonly $gt: RawDate } };
  readonly u: { readonly $set: { readonly lifetimeStartedAt: RawDate; readonly lifetimeEndsAt: RawDate } };
};

/** La commande qui grave un départ, jouée sur ces lignes ; `direct-timer-on-mongo.test.ts` la joue sur une vraie base. */
export const startsTimersIn = (rows: readonly MongoDocument[]) => async ({ updates: [{ q, u }] }: { updates: [RawStart] }) => {
  const matched = rows.filter((row) => matchesMongoWhere(row, {
    id: { in: q._id.$in.map(({ $oid }) => $oid) }, lifetimeStartedAt: q.lifetimeStartedAt, lifetimeEndsAt: { gt: new Date(q.lifetimeEndsAt.$gt.$date) },
  }));
  matched.forEach((row) => Object.assign(row, {
    lifetimeStartedAt: new Date(u.$set.lifetimeStartedAt.$date), lifetimeEndsAt: new Date(u.$set.lifetimeEndsAt.$date),
  }));
  return { ok: 1, n: matched.length, nModified: matched.length };
};
