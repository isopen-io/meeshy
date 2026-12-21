import { act, useState } from 'react';
import { describe, expect, test } from 'bun:test';

import { AdminLink } from '@/components/admin/entity-chip';
import { sessionStore } from '@/lib/api/session';

import { adminIdentityFixture } from './admin-assertions';
import { setupAdminKitTests } from './admin-harness';
import { isolateSessionStore } from '@/test-support/session-isolation';

isolateSessionStore();

const { mount, mounter } = setupAdminKitTests();
const BIGBOSS = adminIdentityFixture({ role: 'BIGBOSS' });
const CIBLE = { kind: 'entity', entity: 'user', id: '64f1c2a9e8b7d6c5b4a39280' } as const;

/**
 * **CE QU'UN VOISIN FAIT SANS LE SAVOIR** — `appQueryClient` s'abonne à
 * `sessionStore` (`api/query-client.ts`, D-6) et VIDE tout le cache dès que
 * l'identité de session change. Les deux magasins étant des singletons de
 * MODULE, partagés par tous les fichiers d'un même processus `bun test`, un
 * voisin qui établit ou quitte une session — y compris par un travail
 * asynchrone qui ATTERRIT après la fin de son fichier — retire la matrice que
 * le témoin d'administration en cours vient de servir.
 */
const changeDeSession = () =>
  sessionStore.getState().establishGuest({
    sessionToken: `jeton-du-voisin-${Math.random()}`,
    guest: { id: 'guest-du-voisin', username: 'voisin', firstName: 'Voi', lastName: 'Sin', language: 'fr' } as never,
  });

/**
 * **UNE RANGÉE PARAÎT APRÈS SA LISTE** — et c'est ce décalage qui rendait le
 * défaut invisible à un témoin naïf : un lecteur DÉJÀ monté garde la dernière
 * valeur que son observateur a lue, donc son lien tient. Le lien qui tombe est
 * celui d'un sous-arbre monté APRÈS le vidage — la rangée d'une liste dont les
 * données arrivent au tour suivant (`AdminEntityList`), un nouvel observateur
 * qui relit un cache vide et n'y trouve plus la matrice.
 */
function ListeQuiPeupleAuTourSuivant({ onReady }: { readonly onReady: (peuple: () => void) => void }) {
  const [peuple, setPeuple] = useState(false);
  onReady(() => setPeuple(true));
  return <div data-liste>{peuple ? <AdminLink target={CIBLE}>Personne 1</AdminLink> : null}</div>;
}

const monteLaListe = async () => {
  let declenche = () => undefined as void;
  const host = await mount(<ListeQuiPeupleAuTourSuivant onReady={(fn) => (declenche = fn)} />, BIGBOSS);
  const peuple = async () => {
    await act(async () => declenche());
    await mounter.settle();
  };
  return { host, peuple };
};

describe('la matrice servie à un témoin d’administration est un FAIT du témoin', () => {
  test('la rangée qui paraît sous la matrice servie porte son lien', async () => {
    const { host, peuple } = await monteLaListe();
    await peuple();
    expect(host.querySelectorAll('a')).toHaveLength(1);
    expect(host.querySelector('a')?.getAttribute('href')).toBe(`/admin/users/${CIBLE.id}`);
  });

  test('un changement de session venu d’un voisin ne retire pas la matrice servie à la rangée qui paraît après lui', async () => {
    const { host, peuple } = await monteLaListe();

    changeDeSession();
    await mounter.settle();
    await peuple();

    expect(host.querySelectorAll('a')).toHaveLength(1);
    expect(host.querySelector('a')?.getAttribute('href')).toBe(`/admin/users/${CIBLE.id}`);
  });

  test('sans matrice servie, la même rangée reste du texte (fail-closed) — la garde ne sert personne en trop', async () => {
    let declenche = () => undefined as void;
    const host = await mount(<ListeQuiPeupleAuTourSuivant onReady={(fn) => (declenche = fn)} />);
    await act(async () => declenche());
    await mounter.settle();
    expect(host.querySelectorAll('a')).toHaveLength(0);
  });
});
