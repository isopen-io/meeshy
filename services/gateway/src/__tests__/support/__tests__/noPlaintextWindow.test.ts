/**
 * #21058 — les témoins du helper LUI-MÊME.
 *
 * Deux obligations, et la SECONDE est celle qui compte : sans elle, on aurait
 * remplacé une sonde fragile par une sonde faible, et le dépôt aurait gagné un
 * faux calme au lieu d'une garantie.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { WINDOW, plaintextWindows, leakedPlaintextWindows } from '../noPlaintextWindow';

const SECRET = 'Rendez-vous porte B, code 4471';

/**
 * La charge EXACTE qui a fait rougir la CI le 2026-11-29 (run 46313492194,
 * tranche 3/3 du gateway), réduite à ses champs : le `keyId` porte `4471` dans
 * son troisième groupe. C'est du hasard imprimé, pas une fuite.
 */
const ENVELOPE_THAT_ACCUSED = JSON.stringify({
  messageId: '507f1f77bcf86cd799439044',
  payload: {},
  eventType: 'link-message',
  sealedPayload: {
    ciphertext: 'ls+LrCa+y0vsIfwjo3fe5OBKV2GP7znqVHG6gtM9yetrpQvd5emBpq9uySX8LYhF',
    keyId: '0665e282-8d73-4471-9016-a26f7655115f',
    iv: 'NGXA7/BaxzM0e23S',
    authTag: 'FN6C6KqABP07nFcuxZ2c+Q==',
    aad: 'delivery-queue:v2',
  },
});

describe('#21058 — une sonde de non-fuite ne doit pas accuser le hasard', () => {
  it("la sonde de QUATRE caractères accusait cette enveloppe — le défaut, épinglé", () => {
    // Ce témoin ne garde pas un comportement : il garde la RAISON du helper.
    // Si un jour il tombe, c'est que la charge a cessé de porter la collision,
    // et le lecteur doit savoir que l'exemple a vieilli — pas croire que le
    // problème n'existait pas.
    expect(ENVELOPE_THAT_ACCUSED).toContain('4471');
  });

  it("le balayage de fenêtres ne l'accuse pas", () => {
    expect(leakedPlaintextWindows(ENVELOPE_THAT_ACCUSED, SECRET)).toEqual([]);
  });

  it('voit une fuite ENTIÈRE du clair', () => {
    const leaked = leakedPlaintextWindows(`{"content":"${SECRET}"}`, SECRET);
    expect(leaked.length).toBeGreaterThan(0);
    expect(leaked[0]).toBe(SECRET.slice(0, WINDOW));
  });

  it("voit une fuite PARTIELLE — c'est ce qui le distingue d'une sonde longue", () => {
    // Une sonde qui aurait cherché SECRET en entier ne verrait rien ici : seul
    // un fragment a fui. C'est le cas que la sonde courte attrapait, et que le
    // helper doit continuer d'attraper.
    expect(leakedPlaintextWindows('{"log":"… porte B, code …"}', SECRET)).not.toEqual([]);
  });

  it('ne voit rien dans une charge qui ne porte aucune fenêtre du clair', () => {
    expect(leakedPlaintextWindows('{"content":"","isEncrypted":true}', SECRET)).toEqual([]);
  });

  it('dit QUELLE fenêtre a fui, et pas seulement que quelque chose a fui', () => {
    // Rendre une LISTE et non un booléen : un témoin qui échoue doit renvoyer
    // son lecteur au morceau exact, sans quoi il lui rend le travail d'enquête
    // de la sonde qu'il remplace.
    const leaked = leakedPlaintextWindows('{"a":"code 4471"}', SECRET);
    expect(leaked).toContain('ode 4471');
  });

  it("un clair plus COURT que la fenêtre se cherche en entier, jamais ignoré", () => {
    // Le cas limite qui, mal écrit, rend un tableau VIDE — donc un témoin
    // toujours vert, donc une garde qui ne garde rien.
    expect(plaintextWindows('abc')).toEqual(['abc']);
    expect(leakedPlaintextWindows('{"x":"abc"}', 'abc')).toEqual(['abc']);
  });

  it('huit caractères de texte précis ne paraissent pas dans du hasard', () => {
    // La justification de WINDOW, mesurée plutôt qu'affirmée : mille enveloppes
    // scellées simulées, aucune fenêtre du clair.
    const randomEnvelopes = Array.from({ length: 1000 }, () =>
      JSON.stringify({ keyId: crypto.randomUUID(), iv: Buffer.from(crypto.getRandomValues(new Uint8Array(12))).toString('base64') }));
    const accused = randomEnvelopes.filter((envelope) => leakedPlaintextWindows(envelope, SECRET).length > 0);
    expect(accused).toEqual([]);
  });
});
