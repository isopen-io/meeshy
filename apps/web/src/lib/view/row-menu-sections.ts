import type { RowActionId, RowMenuItem } from './row-actions';

export type RowMenuSectionId = 'header' | 'reach' | 'organize' | 'more' | 'departure';

export type RowMenuSection = { readonly section: RowMenuSectionId; readonly items: readonly RowMenuItem[] };

const SECTIONS: readonly (readonly [RowMenuSectionId, readonly RowActionId[]])[] = [
  ['header', ['pin', 'mute', 'read']],
  ['reach', ['details']],
  ['organize', ['readingMode', 'rename', 'manageMembers', 'favorite', 'moveTo']],
  ['more', ['invite', 'archive', 'block', 'adminOpen']],
  ['departure', ['leave', 'delete', 'obsolete']],
];

export function rowMenuSections(items: readonly RowMenuItem[]): readonly RowMenuSection[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  return SECTIONS.flatMap(([section, ids]) => {
    const found = ids.flatMap((id) => {
      const item = byId.get(id);
      return item === undefined ? [] : [item];
    });
    return found.length === 0 ? [] : [{ section, items: found }];
  });
}
