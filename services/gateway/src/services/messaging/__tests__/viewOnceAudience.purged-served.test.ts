/**
 * Une vue unique PURGÉE se sert avec un signal explicite (`purged: true`) : l'appareil qui a manqué
 * l'annonce `message:view-once-purged` (hors ligne au-delà de la rétention de sa file) n'a que cette réponse
 * pour apprendre la mort. `isFullyConsumed` ne la dit pas — vrai chez l'auteur pendant la grâce, sans purge.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';

import { projectViewOnceForReader, type ViewOnceReaderState } from '../viewOnceAudience';

const message = (overrides: Record<string, unknown> = {}) => ({
  id: 'm1',
  isViewOnce: true,
  content: 'rendez-vous 22 h',
  translations: [{ targetLanguage: 'fr', translatedContent: 'rendez-vous 22 h' }],
  attachments: [{ id: 'a1' }],
  ...overrides,
});

const state = (overrides: Partial<ViewOnceReaderState> = {}): ViewOnceReaderState => ({
  consumedByMe: false,
  isFullyConsumed: false,
  openedCount: 0,
  recipientCount: 1,
  ...overrides,
});

describe('projectViewOnceForReader — le signal de purge', () => {
  it('sert purged: true avec le contenu retenu quand la vue unique est purgée et jamais ouverte par ce lecteur', () => {
    const served = projectViewOnceForReader(message(), state({ purged: true, isFullyConsumed: true }));
    expect(served).toMatchObject({ purged: true, isFullyConsumed: true, consumedByMe: false, content: '', translations: [], attachments: [] });
  });

  it('sert purged: true aussi à qui l\'avait ouverte', () => {
    const served = projectViewOnceForReader(message(), state({ purged: true, consumedByMe: true, isFullyConsumed: true }));
    expect(served).toMatchObject({ purged: true, content: '' });
  });

  it('ne sert pas purged chez l\'auteur pendant la grâce : tous ont ouvert, rien n\'est purgé', () => {
    const served = projectViewOnceForReader(message(), state({ consumedByMe: true, isFullyConsumed: true, openedCount: 1 }));
    expect(served).not.toHaveProperty('purged');
    expect(served).toMatchObject({ isFullyConsumed: true, content: '' });
  });

  it('ne sert pas purged pour une vue unique intacte', () => {
    const served = projectViewOnceForReader(message(), state());
    expect(served).not.toHaveProperty('purged');
    expect(served).toMatchObject({ content: 'rendez-vous 22 h' });
  });
});
