import { afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { clearFeedbackPill, feedbackPillStore } from '@/lib/view/feedback-pill';

import { announceRefusedProfileEdit } from './app-profile-edits';
import { sessionStore } from './session';

const before = sessionStore.getState();

beforeAll(async () => {
  await loadInterfaceCatalog('fr');
});

afterEach(() => {
  sessionStore.setState(before, true);
  clearFeedbackPill();
});

describe('une modification de profil refusée par le serveur', () => {
  test('nomme le champ et dit que l’ancienne valeur est revenue', async () => {
    await announceRefusedProfileEdit('firstName');
    const pill = feedbackPillStore.getState().current;
    expect(pill?.kind).toBe('error');
    expect(pill?.message).toMatch(/Prénom.*l’ancienne valeur est revenue/);
  });

  test('ne se dit pas au compte suivant', async () => {
    const said = announceRefusedProfileEdit('bio');
    sessionStore.setState({ session: { status: 'authenticated', user: { id: 'autre-compte' } } } as unknown as Parameters<typeof sessionStore.setState>[0]);
    await said;
    expect(feedbackPillStore.getState().current).toBeNull();
  });
});
