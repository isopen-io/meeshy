import { describe, expect, test } from 'bun:test';
import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';

import { GlobalRegistrator } from '@happy-dom/global-registrator';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from './happy-dom-environment';

describe('l’environnement happy-dom des tests', () => {
  test('un lien target="_blank" cliqué n’ouvre aucune page enfant — aucun fetch réel ne part après les tests', async () => {
    ensureHappyDomRegistered();
    const settings = (globalThis.window as unknown as { happyDOM: { settings: { navigation: { disableChildPageNavigation: boolean } } } })
      .happyDOM.settings;
    expect(settings.navigation.disableChildPageNavigation).toBe(true);
    await releaseHappyDomIfRegistered();
  });

  test('libérer le DOM laisse d’abord React vider son travail planifié — aucun rappel ne retombe sur un `window` disparu', async () => {
    ensureHappyDomRegistered();
    const effects: string[] = [];
    const Probe = () => {
      useEffect(() => {
        effects.push('effet');
      });
      return <div>sonde</div>;
    };
    createRoot(document.body.appendChild(document.createElement('div'))).render(<Probe />);

    await releaseHappyDomIfRegistered();

    expect(effects).toEqual(['effet']);
  });

  test('une libération non attendue ne démonte pas le DOM que le fichier suivant vient de réclamer', async () => {
    ensureHappyDomRegistered();
    const pending = releaseHappyDomIfRegistered();
    ensureHappyDomRegistered();

    await pending;

    expect(typeof globalThis.document?.createElement).toBe('function');
    await releaseHappyDomIfRegistered();
  });

  /**
   * DEUX FICHIERS QUI SE CHEVAUCHENT NE SE VOLENT PAS LE DOM GLOBAL (#21431).
   *
   * Distinct du témoin ci-dessus : là, le fichier suivant RÉCLAME À NOUVEAU
   * pendant l'attente — le cas que l'ancienne « période de calme » savait déjà
   * voir. Ici, le second réclamant a réclamé le DOM AVANT que le premier ne
   * commence à le libérer, et ne réclame plus JAMAIS (chaque fichier ne
   * réclame qu'une fois, dans son `beforeAll`) : aucune réclamation nouvelle
   * n'arrive pendant la fenêtre de l'ancienne heuristique, qui désenregistrait
   * donc sous les pieds du second réclamant, encore en cours. C'est la panne
   * mesurée en CI le 2026-12-03 (1367 témoins rouges en cascade, job
   * « Tests · web ») : un composant d'un fichier encore actif, abonné à un
   * store, levait `window.event` à son prochain `setState`.
   */
  test('un second réclamant encore actif empêche le premier de désenregistrer', async () => {
    ensureHappyDomRegistered();
    ensureHappyDomRegistered();
    expect(GlobalRegistrator.isRegistered).toBe(true);

    await releaseHappyDomIfRegistered();
    expect(GlobalRegistrator.isRegistered).toBe(true);

    await releaseHappyDomIfRegistered();
    expect(GlobalRegistrator.isRegistered).toBe(false);
  });
});
