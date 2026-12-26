/**
 * LE CLIQUET DE LA DÉCISION UNIQUE — un huitième exemplaire de « fin `missed`
 * ⇒ notification » rougit (#23583).
 *
 * La décision a vécu en SEPT exemplaires, sous TROIS orthographes de garde
 * (`'missed'`, `CallStatus.missed`, et un `(x.status as string) === 'missed'`).
 * Elle vit désormais dans `endNeedsMissedCallNotice`, et ce témoin interdit de
 * la réécrire là où elle était.
 *
 * ## La PORTÉE, et sa raison
 *
 * `socketio/CallEventsHandler.ts`, ses modules d'événements et
 * `services/CallService.ts` — les seuls qui DÉCIDENT, pour un transport, qu'une
 * fin classée `missed` doit prévenir. Le reste du dépôt compare un statut à `missed` pour d'autres
 * questions parfaitement légitimes (composer un résumé d'appel, filtrer un
 * journal, rendre une liste), et les faire entrer ici rendrait le cliquet
 * bruyant sans rien garder de plus.
 *
 * ## Ce qu'il distingue
 *
 * Une comparaison à `missed` qui cite AUSSI `'ended'` sur la même ligne teste
 * la TERMINALITÉ (« cette fin est-elle terminale ? »), pas la décision. Les
 * trois sites de cette forme sont légitimes et restent.
 *
 * **Sa limite, écrite parce qu'un zéro tu se lit comme une absence** : une
 * disjonction de terminalité étalée sur deux lignes échapperait à la
 * distinction et serait comptée comme une décision — donc un ROUGE, jamais un
 * vert. Aucune n'existe aujourd'hui (mesuré), et l'erreur va dans le sens
 * prudent.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';

const SRC = path.resolve(__dirname, '../../..');

/** Le gestionnaire d'appel et TOUS ses modules d'événements (#26465), relevés sur le disque : un module de plus y entre seul. */
const MODULES_D_EVENEMENTS = fs
  .readdirSync(path.join(SRC, 'socketio'))
  .filter((nom) => /^call-[a-z-]+-events?\.ts$/.test(nom))
  .map((nom) => `socketio/${nom}`);

/** Les fichiers qui décident, pour un transport. */
const PORTEE: readonly string[] = ['socketio/CallEventsHandler.ts', 'services/CallService.ts', ...MODULES_D_EVENEMENTS];

const DECISION = /===\s*(?:'missed'|"missed"|CallStatus\.missed)/;
/** Une comparaison qui cite aussi `'ended'` teste la TERMINALITÉ, pas la décision. */
const TERMINALITE = /'ended'|"ended"|CallStatus\.ended/;

const decisionsEcritesDansLaPortee = (): readonly string[] =>
  PORTEE.flatMap((relatif) =>
    fs
      .readFileSync(path.join(SRC, relatif), 'utf8')
      .split('\n')
      .map((ligne, index) => ({ ligne: ligne.trim(), numero: index + 1 }))
      .filter(({ ligne }) => !ligne.startsWith('*') && !ligne.startsWith('//'))
      .filter(({ ligne }) => DECISION.test(ligne) && !TERMINALITE.test(ligne))
      .map(({ ligne, numero }) => `${relatif}:${numero} — ${ligne}`),
  );

describe('la décision « fin `missed` ⇒ notification » a un site UNIQUE (#23583)', () => {
  it('le balayage lit bien les fichiers de la portée', () => {
    const lus = PORTEE.map((relatif) => fs.readFileSync(path.join(SRC, relatif), 'utf8'));
    expect(lus.join('').length).toBeGreaterThan(250_000);
    // Chaque écoute du gestionnaire vit dans un module de la portée : un module oublié rougit ici, pas en silence.
    const importes = [...(lus[0] ?? '').matchAll(/from '\.\/(call-[a-z-]+-events?)'/g)].map(([, nom]) => `socketio/${nom}.ts`);
    expect(importes).toContain('socketio/call-disconnect-event.ts');
    expect(importes.filter((relatif) => !PORTEE.includes(relatif))).toEqual([]);
  });

  it('les trois comparaisons de TERMINALITÉ subsistent, et elles sont distinguées', () => {
    const terminalite = PORTEE.flatMap((relatif) =>
      fs
        .readFileSync(path.join(SRC, relatif), 'utf8')
        .split('\n')
        .filter((ligne) => DECISION.test(ligne) && TERMINALITE.test(ligne)),
    );
    // Si cette liste tombait à zéro, la distinction ci-dessus ne garderait plus
    // rien et le témoin suivant passerait pour la mauvaise raison.
    expect(terminalite.length).toBeGreaterThanOrEqual(3);
  });

  it('AUCUNE décision n’est réécrite dans la portée — elles passent toutes par `endNeedsMissedCallNotice`', () => {
    expect(decisionsEcritesDansLaPortee()).toEqual([]);
  });

  it('et la décision est bien DÉCLARÉE une fois, dans son module', () => {
    const module = fs.readFileSync(path.join(SRC, 'services/calls/missedCallAfterEnd.ts'), 'utf8');
    expect(module).toMatch(/export const endNeedsMissedCallNotice/);
    expect([...module.matchAll(/===\s*CallStatus\.missed/g)]).toHaveLength(1);
  });
});
