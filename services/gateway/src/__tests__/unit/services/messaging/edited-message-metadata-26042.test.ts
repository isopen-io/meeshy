/**
 * #26042 — un message de Bring MODIFIÉ perd son indicateur : le lecteur lirait sinon la phrase d'origine à la place du
 * texte réécrit. Posé sur les trois transports d'édition, liens réconciliés ou non.
 *
 * @jest-environment node
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from '@jest/globals';
import { editedMessageMetadata } from '../../../../services/messaging/editedMessageMetadata';

const mark = { kind: 'bring', bringId: 'a'.repeat(24), direction: 'sent', phrase: 'need_help' };
const link = { url: 'https://a.b', token: 't' } as never;

describe('editedMessageMetadata', () => {
  it('retire l’indicateur, liens réconciliés ou en panne, et garde le reste', () => {
    expect(editedMessageMetadata(mark, { reconciled: true, trackingLinks: [] })).toEqual({ metadata: null });
    expect(editedMessageMetadata(mark, { reconciled: false, trackingLinks: [] })).toEqual({ metadata: null });
    expect(editedMessageMetadata({ ...mark, location: 1 }, { reconciled: false, trackingLinks: [] })).toEqual({ metadata: { location: 1 } });
    expect(editedMessageMetadata(mark, { reconciled: true, trackingLinks: [link] })).toEqual({ metadata: { trackingLinks: [link] } });
  });

  it('un message ordinaire s’édite comme avant : réécrit si les liens sont établis, intact sinon', () => {
    expect(editedMessageMetadata({ location: 1 }, { reconciled: true, trackingLinks: [] })).toEqual({ metadata: { location: 1 } });
    expect(editedMessageMetadata({ location: 1 }, { reconciled: false, trackingLinks: [] })).toEqual({});
  });

  it.each([['socketio/handlers/MessageHandler.ts', 1], ['routes/messages-writes.ts', 1], ['routes/conversations/messages-advanced-edit.ts', 2]])(
    '%s compose sa métadonnée ici, et nulle part ailleurs',
    (file, sites) => {
      const source = readFileSync(join(__dirname, '../../../..', file), 'utf8');
      expect(source.match(/editedMessageMetadata\(/g)).toHaveLength(sites);
      expect(source).not.toContain('mergeTrackingLinksIntoMetadata');
    },
  );
});
