import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';

import { isProductionApi, readTarget } from './cible.mjs';
import { comparer, depouiller } from './depouillement.mjs';
import { mesurer } from './mesurer.mjs';
import { decodeSocketEvents, expurgeur, normaliser } from './normaliser.mjs';
import { demarrerServeurSimule } from './serveur-simule.mjs';

const COMPTE = { MESURE_COMPTE: 'camille.essai', MESURE_MOT_DE_PASSE: 'mot-de-passe-jamais-ecrit' };

describe('la cible', () => {
  test('sans adresse, le banc vise le staging', () => {
    assert.equal(readTarget(COMPTE).base, 'https://staging.meeshy.me');
  });

  for (const url of ['https://meeshy.me', 'https://www.meeshy.me', 'https://gate.meeshy.me', 'https://staging.meeshy.me.exemple.org', 'http://staging.meeshy.me']) {
    test(`refuse ${url}`, () => {
      assert.throws(() => readTarget({ ...COMPTE, MESURE_URL: url }), /staging ou un serveur local/);
    });
  }

  test('un serveur local passe', () => {
    assert.equal(readTarget({ ...COMPTE, MESURE_URL: 'http://127.0.0.1:4000/' }).base, 'http://127.0.0.1:4000');
  });

  test('sans compte, il nomme les variables à poser', () => {
    assert.throws(() => readTarget({}), /MESURE_COMPTE.*MESURE_MOT_DE_PASSE/s);
  });

  test('un second compte, celui qui a des proches, se lit sous son nom', () => {
    const env = { ...COMPTE, MESURE_PROCHES_COMPTE: 'autre', MESURE_PROCHES_MOT_DE_PASSE: 'secret', MESURE_PROCHES_CONVERSATION: 'a'.repeat(24) };
    const cible = readTarget(env, 'proches');
    assert.deepEqual([cible.profil, cible.identifiant, cible.conversation], ['proches', 'autre', 'a'.repeat(24)]);
  });

  test('un appel d’API vers la production se reconnaît, le staging et une image non', () => {
    assert.equal(isProductionApi('https://gate.meeshy.me/api/v1/me'), true);
    assert.equal(isProductionApi('https://meeshy.me/api/v1/me'), true);
    assert.equal(isProductionApi('https://gate.staging.meeshy.me/api/v1/me'), false);
    assert.equal(isProductionApi('https://meeshy.me/images/logo.svg'), false);
  });
});

describe('ce qui est écrit', () => {
  test('une adresse perd ses identifiants, ses valeurs et le nom du compte', () => {
    const vue = normaliser(`https://gate.staging.meeshy.me/api/v1/users/camille.essai/posts/${'b'.repeat(24)}?cursor=abc&limit=20`, ['camille.essai']);
    assert.equal(vue.path, '/api/v1/users/:compte/posts/:id');
    assert.equal(vue.query, 'cursor&limit');
    assert.doesNotMatch(JSON.stringify(vue), /camille|abc|bbbb/);
  });

  test('deux recherches différentes restent distinctes sans être lisibles', () => {
    const a = normaliser('https://x.test/api/v1/users/search?q=ines');
    const b = normaliser('https://x.test/api/v1/users/search?q=paul');
    assert.notEqual(a.adresse, b.adresse);
    assert.doesNotMatch(a.adresse, /ines/);
  });

  test('un message d’erreur ne porte ni le compte ni le mot de passe', () => {
    assert.equal(expurgeur(['camille', 'secret'])('fill("secret") pour camille'), 'fill("***") pour ***');
  });

  test('du socket, seuls les noms d’événements sont gardés', () => {
    assert.deepEqual(decodeSocketEvents('42["typing:start",{"conversationId":"x"}]\u001e2\u001e421["message:send",{"content":"bonjour"}]'), ['typing:start', 'message:send']);
  });
});

const ligne = (more) => ({ via: 'page', segment: 's1', method: 'GET', path: '/api/v1/me', adresse: 'me', status: 200, wireStatus: 200, encoded: 100, ...more });

describe('le dépouillement', () => {
  test('une lecture passée par le service worker compte une fois, sur le fil', () => {
    const { total } = depouiller([ligne({ fromServiceWorker: true, wireStatus: undefined, encoded: 0 }), ligne({ via: 'sw', wireStatus: 304 })]);
    assert.deepEqual([total.requetes, total.get, total.get304], [1, 1, 1]);
  });

  test('annulée côté page et relevée côté service worker : une seule', () => {
    const { total } = depouiller([ligne({ failed: 'net::ERR_ABORTED', canceled: true, status: undefined, wireStatus: undefined, partie: true }), ligne({ via: 'sw' })]);
    assert.equal(total.requetes, 1);
    assert.equal(total.annulees, 0);
  });

  test('annulée sans jumelle, elle est tout de même partie', () => {
    const { total } = depouiller([ligne({ failed: 'net::ERR_ABORTED', canceled: true, status: undefined, wireStatus: undefined, partie: true })]);
    assert.deepEqual([total.requetes, total.annulees], [1, 1]);
  });

  test('une jumelle ne sert qu’une fois : deux lectures, dont une annulée hors du service worker, font deux', () => {
    const annulee = ligne({ failed: 'net::ERR_ABORTED', canceled: true, status: undefined, wireStatus: undefined, partie: true });
    assert.equal(depouiller([annulee, annulee, ligne({ via: 'sw' })]).total.requetes, 2);
  });

  test('hors réseau, rien n’est parti ; servie par le cache du navigateur non plus', () => {
    const { total } = depouiller([
      ligne({ failed: 'net::ERR_INTERNET_DISCONNECTED', status: undefined, wireStatus: undefined }),
      ligne({ fromDiskCache: true, wireStatus: undefined, encoded: 0 }),
    ]);
    assert.deepEqual([total.requetes, total.horsReseau, total.cache], [0, 1, 1]);
  });

  test('par scénario : lectures, écritures, pré-vols, octets ; le socket et les fichiers à part', () => {
    const { scenarios, total } = depouiller([
      ligne({}),
      ligne({ method: 'OPTIONS', encoded: 0 }),
      ligne({ method: 'POST', segment: 's2' }),
      ligne({ path: '/socket.io/', segment: 's2', socketOut: ['conversation:join'] }),
      ligne({ path: '/assets/app.js' }),
    ]);
    assert.deepEqual(scenarios.map(({ scenario, get, ecritures, options, requetes, octets }) => [scenario, get, ecritures, options, requetes, octets]), [
      ['s1', 1, 0, 1, 2, 100],
      ['s2', 0, 1, 0, 1, 100],
    ]);
    assert.deepEqual(scenarios[1].emis, { 'conversation:join': 1 });
    assert.equal(total.requetes, 3);
  });

  test('un scénario muet reste au tableau, à zéro', () => {
    assert.deepEqual(depouiller([ligne({})], ['s1', 's9-repos']).scenarios.map(({ scenario, requetes }) => [scenario, requetes]), [['s1', 1], ['s9-repos', 0]]);
  });

  test('deux mesures se comparent scénario par scénario', () => {
    const avant = depouiller([ligne({}), ligne({}), ligne({ segment: 's2' })]);
    const apres = depouiller([ligne({}), ligne({ segment: 's3' })]);
    assert.deepEqual(comparer(avant, apres).map(({ scenario, avant: a, apres: b, ecart }) => [scenario, a, b, ecart]), [
      ['s1', 2, 1, -1],
      ['s2', 1, 0, -1],
      ['s3', 0, 1, 1],
      ['total', 3, 2, -1],
    ]);
  });
});

describe('le parcours entier, contre un serveur simulé', () => {
  test('ce que le banc compte est ce que le serveur a reçu', { timeout: 120_000 }, async (t) => {
    const serveur = await demarrerServeurSimule();
    t.after(serveur.close);
    const sortie = mkdtempSync(join(tmpdir(), 'mesure-reseau-'));
    const env = { ...COMPTE, MESURE_URL: serveur.base };
    const resultat = await mesurer({ env, sortie, rythme: 'essai', proxy: false, dire: () => {} });

    const recues = serveur.recues();
    const parMethode = (rows) => rows.reduce((acc, method) => ({ ...acc, [method]: (acc[method] ?? 0) + 1 }), {});
    const reçu = parMethode(recues.map(({ method }) => method));
    assert.deepEqual(
      { GET: resultat.total.get, OPTIONS: resultat.total.options, POST: resultat.total.ecritures },
      { GET: reçu.GET, OPTIONS: reçu.OPTIONS, POST: reçu.POST },
    );
    assert.equal(resultat.total.get304, recues.filter(({ status }) => status === 304).length);

    const de = (prefixe) => resultat.scenarios.find(({ scenario }) => scenario.startsWith(prefixe));
    assert.equal(de('24-').get, 1, 'le retour d’onglet atteint `window` : la relecture au focus est mesurée');
    assert.equal(de('04-').get, 2, 'la lecture annulée à l’ouverture du fil compte une fois');
    assert.equal(de('21-').requetes, 0, 'pendant la coupure, rien ne part');
    assert.equal(de('22-').get, 1, 'la reprise du réseau relit');
    assert.ok(de('20-').get >= 1, 'ce qui part tout seul au repos est vu');
    assert.ok(de('02-').emis['app:activity'] >= 1, 'les événements émis au socket sont nommés');

    const ecrits = readdirSync(sortie);
    assert.deepEqual(ecrits.sort(), ['bilan.json', 'bilan.md', 'requetes.json']);
    for (const fichier of ecrits) assert.doesNotMatch(readFileSync(join(sortie, fichier), 'utf8'), /camille|mot-de-passe|jeton-simule/);
    assert.match(readFileSync(join(sortie, 'bilan.md'), 'utf8'), /HTTP\/1\.1/);
  });

  test('une page qui appelle la production arrête la mesure', { timeout: 60_000 }, async (t) => {
    const serveur = await demarrerServeurSimule({ appelleLaProduction: true });
    t.after(serveur.close);
    const sortie = mkdtempSync(join(tmpdir(), 'mesure-reseau-'));
    await assert.rejects(
      mesurer({ env: { ...COMPTE, MESURE_URL: serveur.base }, sortie, rythme: 'essai', proxy: false, dire: () => {} }),
      /production/,
    );
  });
});
