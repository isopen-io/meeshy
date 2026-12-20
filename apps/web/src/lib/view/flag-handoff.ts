import type { PlacedMessage } from '@/lib/grouping';

import { threadRowKeyOf } from './use-arrival-motion';

/**
 * LES DRAPEAUX D'UNE SUITE CHANGENT DE PORTEUR SUR PLACE (#25180, demande
 * porteur) — en Script et en Focal, quand un message rejoint une suite (ou que
 * sa traduction arrive), les drapeaux de l'ancien porteur s'effacent là où ils
 * sont et ceux du nouveau paraissent là où ils seront : jamais un glissement.
 * Le fondu sortant tient la première part de `ARRIVAL_MOTION_MS`, le fondu
 * entrant la dernière ; les rangées que le changement décale glissent sur la
 * même durée (`row-settle-flip.ts`). Jumelle iOS : `MessageArrivalMotion`.
 */
export const FLAG_HANDOFF_OUT_END = 0.4;
export const FLAG_HANDOFF_IN_START = 0.6;

export type FlagCarriers = ReadonlyMap<string, string>;

export type FlagHandoff = { readonly from: string; readonly to: string };

export type FlagMotion = { readonly vanishing: ReadonlySet<string>; readonly appearing: ReadonlySet<string> };

export type FlagMotionKind = 'vanishing' | 'appearing';

export function flagCarriersOf(rows: readonly PlacedMessage[]): FlagCarriers {
  const keyOf = new Map(rows.map((row) => [row.message.id, threadRowKeyOf(row.message)]));
  return new Map(
    rows.flatMap((row) => {
      const carrier = threadRowKeyOf(row.message);
      return (row.flagGroup ?? []).flatMap((id) => {
        const member = keyOf.get(id);
        return member === undefined ? [] : [[member, carrier] as const];
      });
    }),
  );
}

export function flagHandoffsOf(params: { readonly previous: FlagCarriers; readonly next: FlagCarriers }): readonly FlagHandoff[] {
  return [...params.previous].flatMap(([member, carrier]) => {
    const to = member === carrier ? params.next.get(member) : undefined;
    return to === undefined || to === member ? [] : [{ from: member, to }];
  });
}

export function flagMotionOf(motion: FlagMotion | null, key: string): { readonly flagMotion?: FlagMotionKind } {
  if (motion === null) return {};
  if (motion.vanishing.has(key)) return { flagMotion: 'vanishing' };
  return motion.appearing.has(key) ? { flagMotion: 'appearing' } : {};
}
