/**
 * UserManagementService.updateUser — une bio réécrite par l'administration
 * porte sa propre langue et perd les traductions de l'ancienne (#19395) : la
 * fiche ne doit jamais étiqueter « Traduit du français » une bio anglaise, ni
 * envoyer au translator un texte anglais présenté comme français.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';

import { makeUser, makePrisma, makeService } from './user-management-mocks';

function ecrit(update: jest.Mock): Record<string, unknown> {
  return (update.mock.calls[0][0] as { data: Record<string, unknown> }).data;
}

describe('updateUser — la langue de la bio suit la bio (#19395)', () => {
  it('une bio réécrite est étiquetée de SA langue et ses anciennes traductions sont écartées', async () => {
    const update = jest.fn().mockResolvedValue(makeUser({}));
    const svc = makeService(makePrisma({ findUnique: jest.fn().mockResolvedValue(makeUser({})), update }));

    await svc.updateUser('user-id', { bio: 'I am a designer and I live in London with my two cats.' } as never);

    expect(ecrit(update)).toMatchObject({ bioLanguage: 'en', bioTranslations: null });
  });

  it('une écriture sans bio ne touche ni à sa langue ni à ses traductions', async () => {
    const update = jest.fn().mockResolvedValue(makeUser({}));
    const svc = makeService(makePrisma({ findUnique: jest.fn().mockResolvedValue(makeUser({})), update }));

    await svc.updateUser('user-id', { firstName: 'Ada' } as never);

    expect(ecrit(update)).not.toHaveProperty('bioLanguage');
    expect(ecrit(update)).not.toHaveProperty('bioTranslations');
  });
});
