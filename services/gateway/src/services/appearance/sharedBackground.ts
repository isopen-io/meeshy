import { APPEARANCE_VERSION, readSharedBackground, type SharedBackground } from '@meeshy/shared/types/conversation-appearance';

/**
 * `Conversation.sharedBackground` tel qu'il SORT, par toutes les portes : lu de façon
 * TOLÉRANTE, puis recomposé. Un fond que cette passerelle ne connaît pas se sert
 * `null`, un champ de trop ne sort pas.
 */
export function servedSharedBackground(stored: unknown): SharedBackground | null {
  const background = readSharedBackground(stored);
  return background === null ? null : { v: APPEARANCE_VERSION, background };
}

/**
 * Ce qu'une réponse en DÉCLARE, clé par clé : ouverte, elle laisserait partir ce que
 * personne n'a voulu servir ; incomplète, elle effacerait un champ du contrat.
 */
export const sharedBackgroundJsonSchema = {
  type: 'object',
  nullable: true,
  properties: {
    v: { type: 'integer' },
    background: {
      type: 'object',
      properties: {
        kind: { type: 'string' },
        pack: { type: 'string' },
        design: { type: 'string' },
        color: { type: 'string' },
        attachmentId: { type: 'string' },
        veil: { type: 'number' },
        blur: { type: 'integer' },
      },
    },
  },
} as const;

/** Ce qui se voit, sans son voile ni son flou : les régler n'est pas changer de fond. */
function identityOf({ background }: SharedBackground): string {
  switch (background.kind) {
    case 'design':
      return `design:${background.pack}/${background.design}`;
    case 'solid':
      return `solid:${background.color}`;
    case 'photo':
    case 'video':
      return `file:${background.attachmentId}`;
  }
}

export type SharedBackgroundChange = 'set' | 'reset';

/** Ce que le fil annonce ; `null` : rien n'a changé, ou seulement le voile ou le flou. */
export function sharedBackgroundChange(before: SharedBackground | null, after: SharedBackground | null): SharedBackgroundChange | null {
  if (after === null) return before === null ? null : 'reset';
  return before !== null && identityOf(before) === identityOf(after) ? null : 'set';
}
