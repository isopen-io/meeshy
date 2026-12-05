import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, test } from 'bun:test';

import { chromiumCandidates, pageDiagnostics, watchPage } from './browser.mjs';

/**
 * UN GATE DE PEAU QUI EXPIRE DOIT DIRE POURQUOI (#6971).
 *
 * Les dix-huit gates de peau collectent tous les erreurs de page
 * (`page.on('pageerror', …)`) et les LISENT tous à la dernière ligne de leur
 * boucle — de 50 à 280 lignes plus loin. Entre les deux, le moindre
 * `waitForSelector` qui expire lève, l'exception saute par-dessus la lecture,
 * remonte au `finally` et tue le processus : le journal d'intégration continue
 * ne montre que « Timeout 10000ms exceeded », et les erreurs de page qui
 * l'EXPLIQUENT sont jetées alors qu'elles étaient en mémoire.
 *
 * Mesuré sur le run `35303238441` : `[data-link-submit]` jamais visible, et
 * rien pour trancher entre « l'écran a levé » et « le chunk était lent ». Le
 * même gate rendait 268 témoins verts en local, `aucune erreur de page — []`.
 *
 * La collecte vit donc au point d'entrée PARTAGÉ (38 gates l'importent) et non
 * dans chaque boucle : c'est ce que `browser.mjs` dit déjà de lui-même — une
 * chose écrite à plusieurs endroits finit par être écrite de plusieurs façons.
 */

type Listener = (payload: unknown) => void;

const fakePage = (url: string) => {
  const listeners = new Map<string, Listener[]>();
  return {
    url: () => url,
    on(event: string, listener: Listener) {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
      return this;
    },
    emit(event: string, payload: unknown) {
      for (const listener of listeners.get(event) ?? []) listener(payload);
    },
  };
};

describe("le diagnostic d'un gate de peau", () => {
  test('ne dit rien quand aucune page ne fut ouverte', () => {
    expect(pageDiagnostics([])).toBe('');
  });

  test("nomme l'URL de la page ouverte, même sans erreur — c'est elle qui situe le timeout", () => {
    const page = fakePage('http://127.0.0.1:4173/links/share/new');
    const watched = watchPage(page as never);

    expect(pageDiagnostics([watched])).toContain('/links/share/new');
  });

  test("rend les erreurs de page collectées, dans l'ordre d'arrivée", () => {
    const page = fakePage('http://127.0.0.1:4173/links/share/new');
    const watched = watchPage(page as never);

    page.emit('pageerror', new Error("Failed to fetch dynamically imported module: share-link-new.js"));
    page.emit('pageerror', new Error('Missing initialPageParam'));

    const report = pageDiagnostics([watched]);
    expect(report).toContain('Failed to fetch dynamically imported module');
    expect(report).toContain('Missing initialPageParam');
    expect(report.indexOf('Failed to fetch')).toBeLessThan(report.indexOf('Missing initialPageParam'));
  });

  test("dit explicitement qu'aucune erreur de page n'est arrivée — l'absence est une INFORMATION, pas un silence", () => {
    const page = fakePage('http://127.0.0.1:4173/links/share');
    const watched = watchPage(page as never);

    expect(pageDiagnostics([watched])).toMatch(/aucune erreur de page/i);
  });

  test('rend les messages de console de niveau erreur, qu\'un `pageerror` ne porte pas', () => {
    const page = fakePage('http://127.0.0.1:4173/links/share/new');
    const watched = watchPage(page as never);

    page.emit('console', { type: () => 'error', text: () => 'GET /assets/chunk.js 404' });
    page.emit('console', { type: () => 'log', text: () => 'un journal ordinaire, à ne PAS remonter' });

    const report = pageDiagnostics([watched]);
    expect(report).toContain('404');
    expect(report).not.toContain('un journal ordinaire');
  });

  test('sépare les pages, pour que deux gabarits ne mélangent pas leurs causes', () => {
    const grand = fakePage('http://127.0.0.1:4173/links/share/new');
    const petit = fakePage('http://127.0.0.1:4173/links');
    const a = watchPage(grand as never);
    const b = watchPage(petit as never);

    grand.emit('pageerror', new Error('la cause du grand gabarit'));

    const report = pageDiagnostics([a, b]);
    expect(report).toContain('la cause du grand gabarit');
    expect(report).toContain('/links/share/new');
    expect(report).toContain('/links');
  });
});

/**
 * OÙ EST CHROMIUM — LA QUESTION SE RÉSOUT, ELLE NE S'ÉPINGLE PAS (#21936).
 *
 * `browser.mjs` annonçait « trois sources » dont la deuxième est « le conteneur
 * de développement S'IL PORTE le binaire », et n'en connaissait qu'un chemin
 * figé : `/opt/pw-browsers/chromium-1194/chrome-linux/chrome`. Le conteneur
 * porte `chromium-1243`, la version de Playwright du dépôt attend
 * `chromium-1255` : les deux candidats absents, les 81 gardes de navigateur du
 * dépôt mouraient sur `Executable doesn't exist` avant leur premier témoin.
 *
 * C'est la leçon 551 appliquée à elle-même. Elle avait conclu que le réglage
 * appartenait à ce module partagé, « une seule ligne à corriger le jour où le
 * conteneur change de version ». Le jour est venu ; personne ne pouvait le
 * voir, puisque le défaut ne se montre que sur une machine dont la révision
 * diffère de celle qui a écrit la ligne. **Un réglage d'environnement qui se
 * corrige à la main le jour d'un changement est un réglage qui sera faux** :
 * la seule forme qui tienne énumère ce qui EST là.
 *
 * L'ordre porte la sûreté du lot. `null` — la résolution de Playwright — passe
 * en premier : c'est le chemin que la CI emprunte déjà aujourd'hui, le chemin
 * épinglé étant absent des runners GitHub. Les candidats de conteneur ne sont
 * essayés qu'après son échec, qui ne survient pas en CI.
 */
describe('où est Chromium', () => {
  const withEnv = <T>(patch: Record<string, string | undefined>, body: () => T): T => {
    const saved = Object.keys(patch).map((key) => [key, process.env[key]] as const);
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    try {
      return body();
    } finally {
      for (const [key, value] of saved) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  };

  const unforced = { CHROMIUM: undefined, PW_CHROMIUM: undefined };

  test('$CHROMIUM tranche seul : aucun autre candidat ne sera essayé', () => {
    expect(withEnv({ ...unforced, CHROMIUM: '/choisi/par/la/main' }, chromiumCandidates)).toEqual(['/choisi/par/la/main']);
  });

  test('$PW_CHROMIUM tranche aussi — le nom que le générateur des cadres emploie déjà', () => {
    expect(withEnv({ ...unforced, PW_CHROMIUM: '/autre/nom' }, chromiumCandidates)).toEqual(['/autre/nom']);
  });

  test("sans variable, le PREMIER candidat est la résolution de Playwright — l'identité de la CI", () => {
    expect(withEnv(unforced, chromiumCandidates)[0]).toBeNull();
  });

  test('sans variable, tout candidat NOMMÉ existe sur ce disque : un chemin épinglé ne peut plus entrer', () => {
    const named = withEnv(unforced, chromiumCandidates).filter((candidate) => candidate !== null);
    expect(named.filter((candidate) => !existsSync(candidate))).toEqual([]);
  });

  test('un conteneur qui porte un Chromium sous /opt/pw-browsers en propose au moins un', () => {
    if (!existsSync('/opt/pw-browsers')) return;
    expect(withEnv(unforced, chromiumCandidates).length).toBeGreaterThan(1);
  });

  // La garde porte sur le CODE, pas sur la prose : une révision nommée entre
  // accents graves explique le défaut et doit rester lisible, tandis qu'un
  // chemin épinglé vit dans un littéral de chaîne. D'où les guillemets dans le
  // motif — et la garde se juge donc aussi elle-même, ce fichier compris.
  test("aucune garde de apps/web n'épingle une révision de Chromium dans un littéral", () => {
    const root = new URL('..', import.meta.url).pathname;
    const sources = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((entry) => entry.endsWith('.mjs') || entry.endsWith('.ts'))
      .map((entry) => join(root, entry))
      .filter((file) => statSync(file).isFile());
    const pinned = sources.filter((file) => /['"][^'"\n]*chromium[_a-z]*-\d+\//.test(readFileSync(file, 'utf8')));
    expect(pinned.map((file) => file.slice(root.length))).toEqual([]);
  });
});
