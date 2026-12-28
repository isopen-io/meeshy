import type { RelationPersonSettings } from '@meeshy/shared/types/relation-person-settings';
import type { RelationSettingsBlocks, RelationSettingsInclusion } from '@meeshy/shared/types/grouped-settings';

/**
 * **CE QUE LA PASSERELLE A RÉPONDU** (#26646) — le `data` relevé de `GET /relations/:userId/settings?include=…` pour un
 * Sang à qui sommeil et déplacement sont coupés (`buildSharedStatesApp`, `services/gateway/src/__tests__/helpers`).
 */
export const SANG = '507f1f77bcf86cd799439022';

const LOCK = { lockedByLevel: false, bloodBundleAccepted: false } as const;
const shared = { ...LOCK, userId: SANG, shared: true } as const;
const cut = { ...shared, shared: false } as const;

/** Sans `include` : la réponse d'avant, et celle de toute passerelle plus ancienne. */
export const PERSON_SETTINGS: RelationPersonSettings = {
  userId: SANG,
  bringBlocked: false,
  talkieBlocked: false,
  togetherBlocked: false,
  bloodLocationMuted: false,
  listeningCategoryShared: true,
  newsNotify: true,
  listeningTitleShared: false,
  locationShared: false,
  locationHistoryShared: false,
  proximityShared: false,
  ...LOCK,
  ritualSharesLocked: false,
};

export type PersonBlocks = Omit<RelationSettingsBlocks, 'blood-location'>;

export const PERSON_BLOCKS: PersonBlocks = {
  activity: shared,
  battery: { ...shared, receive: 'all' },
  'call-availability': { userId: SANG, shared: true },
  fall: shared,
  inactivity: shared,
  motion: cut,
  'phone-call': shared,
  'phone-reachability': shared,
  sleep: cut,
  unwell: shared,
};

const namesIn = (path: string): readonly string[] | null => new URLSearchParams(path.split('?')[1]).get('include')?.split(',') ?? null;

/** Ce que rend `GET /relations/<Sang>/settings`, avec ou sans `include` : les blocs demandés, jamais un de plus. */
export function personSettingsAnswer(path: string, blocks: Partial<PersonBlocks> = PERSON_BLOCKS): RelationPersonSettings & RelationSettingsInclusion {
  const names = namesIn(path);
  if (names === null) return PERSON_SETTINGS;
  return { ...PERSON_SETTINGS, accessLevel: 'BLOOD', domains: Object.fromEntries(Object.entries(blocks).filter(([name]) => names.includes(name))) };
}

/** Le bloc que sert la route unitaire `GET /relations/<Sang>/<domaine>/settings`. */
export const personBlockAt = (path: string): PersonBlocks[keyof PersonBlocks] | null =>
  PERSON_BLOCKS[/\/relations\/[^/]+\/([a-z-]+)\/settings$/u.exec(path)?.[1] as keyof PersonBlocks] ?? null;
