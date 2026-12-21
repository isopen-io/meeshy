import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { gameBlockFixture, gameFactsFixture } from '@/lib/api/game-fixture';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { recordRebounds } from '@/test-support/record-rebounds';

import { GameMissions } from './game-missions';
import { personalWindowLabel } from '@/lib/game/personal-outside-window';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, rerender, unmountAll, click } = createActMounter();

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/me/progression' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
afterEach(unmountAll);

/** Midi LOCAL du jour de la fixture (`2026-10-05`) : les missions du jour sont dans leur plage. */
const FIXTURE_NOON = new Date(2026, 9, 5, 12);

const props = (patch: Parameters<typeof gameBlockFixture>[0] = {}, extra: Partial<Parameters<typeof GameMissions>[0]> = {}) => {
  const game = gameBlockFixture(patch);
  return {
    missions: game.missions,
    chest: game.chest,
    held: game.treasury.held,
    level: game.level.level,
    prismHour: game.boosts.prismHour,
    online: true,
    pendingRerollId: null,
    chestOpening: false,
    onReroll: () => undefined,
    onClaim: () => undefined,
    now: FIXTURE_NOON,
    ...extra,
  } satisfies Parameters<typeof GameMissions>[0];
};

const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('les missions du jour', () => {
  const page = text(renderToStaticMarkup(<GameMissions {...props()} />));

  test('trois missions, dites en clair, avec leur avancement et leur récompense', () => {
    expect(page).toContain('Envoyer 5 messages');
    expect(page).toContain('Écrire dans 3 conversations différentes');
    expect(page).toContain('Publier 2 posts');
    expect(page).toContain('5 / 5');
    expect(page).toContain('1 / 3');
    expect(page).toContain('+36 étincelles');
  });

  test('une mission faite se dit faite', () => {
    expect(page).toContain('Réalisé');
  });

  test('la difficulté se lit', () => {
    expect(page).toContain('Acte I');
    expect(page).toContain('Acte II');
    expect(page).toContain('Acte III');
  });

  test('l’Heure du Prisme se dit, avec ses bornes', () => {
    expect(page).toMatch(/Heure du Prisme\s*:\s*\d{2}:\d{2}\s*–\s*\d{2}:\d{2}/);
  });

  test('la mission Or annonce sa Gloire', () => {
    const game = gameBlockFixture();
    const gold = { ...game.missions, items: [...game.missions.items.slice(0, 2), { ...game.missions.items[2]!, difficulty: 'gold' as const, glory: 40 }] };
    expect(text(renderToStaticMarkup(<GameMissions {...props({}, { missions: gold })} />))).toContain('+40 de gloire');
  });
});

describe('changer de mission', () => {
  test('une seule fois par jour : le bouton n’est posé que sur les missions à faire, avec son prix', () => {
    const html = renderToStaticMarkup(<GameMissions {...props()} />);
    expect(html.match(/data-game-reroll/g)).toHaveLength(2);
    expect(text(html)).toContain('Changer · 1 Meesh');
  });

  test('avant le changement : les Meeshes en poche et son prix — jamais ce qui restera (#9705, #11178)', () => {
    const page = text(renderToStaticMarkup(<GameMissions {...props({ balance: 3 })} />));
    expect(page).toContain('Tu as 3 Meeshes');
    expect(page).toContain('Il faut 1 Meesh');
    expect(page).not.toContain('2 Meeshes');
  });

  test('sans Meesh : le changement n’est pas offert, et la ligne dit combien il manque', () => {
    const html = renderToStaticMarkup(<GameMissions {...props({ balance: 0 })} />);
    expect(html).not.toContain('data-game-reroll=""');
    expect(html).toMatch(/data-game-spend-reroll=""[^>]*aria-label="Changer · 1 Meesh"/);
    expect(text(html)).toContain('Il manque 1 Meesh');
  });

  test('une fois le changement du jour pris : plus aucun bouton', () => {
    const html = renderToStaticMarkup(<GameMissions {...props({ rerollsUsedToday: 1 })} />);
    expect(html).not.toContain('data-game-reroll');
    expect(html).not.toContain('data-game-spend');
  });

  test('hors ligne : le bouton se tait et l’écran le dit', () => {
    const html = renderToStaticMarkup(<GameMissions {...props({}, { online: false })} />);
    expect(html).toContain('data-game-reroll=""');
    expect(html).toMatch(/aria-disabled="true"[^>]*data-game-reroll=""/);
  });

  test('le toucher envoie l’identifiant de LA mission', async () => {
    const asked: string[] = [];
    const host = await mount(<GameMissions {...props({}, { onReroll: (id) => asked.push(id) })} />);
    const buttons = host.querySelectorAll<HTMLElement>('[data-game-reroll]');
    await click(buttons[0] ?? null);
    expect(asked).toEqual(['m-medium']);
  });

  test('pendant le changement, la mission attend sa remplaçante', () => {
    const html = renderToStaticMarkup(<GameMissions {...props({}, { pendingRerollId: 'm-medium' })} />);
    expect(html).toMatch(/data-game-mission="m-medium"[^>]*aria-busy="true"/);
  });

  test('l’échec se lit sous les missions', () => {
    const html = renderToStaticMarkup(<GameMissions {...props({}, { errors: { reroll: 'Tu as déjà changé un acte aujourd’hui.' } })} />);
    expect(html).toContain('role="alert"');
    expect(text(html)).toContain('déjà changé un acte');
  });
});

describe('le coffre', () => {
  test('fermé tant que les missions ne sont pas finies, avec ce qu’il attend', () => {
    const page = text(renderToStaticMarkup(<GameMissions {...props()} />));
    expect(page).toContain('Réalise les trois actes du rêve');
    expect(page).toMatch(/Actes réalisés \d \/ 3/);
  });

  const done = (patch: Parameters<typeof gameBlockFixture>[0] = {}) => {
    const items = gameBlockFixture().missions.items.map((m) => ({ ...m, progress: m.target, completedAt: '2026-10-05T10:00:00.000Z' }));
    return props({ missions: items, ...patch });
  };

  test('prêt : un bouton, une seule façon de l’ouvrir', () => {
    const html = renderToStaticMarkup(<GameMissions {...done()} />);
    expect(html.match(/data-game-chest-open/g)).toHaveLength(1);
    expect(text(html)).toContain('Ouvrir l’Offrande');
  });

  test('le toucher ouvre', async () => {
    let opened = 0;
    const host = await mount(<GameMissions {...done()} onClaim={() => (opened += 1)} />);
    await click(host.querySelector('[data-game-chest-open]'));
    expect(opened).toBe(1);
  });

  test('ouvert : le contenu servi se montre, en récompenses posées sur le coffre', () => {
    const html = renderToStaticMarkup(
      <GameMissions {...done({ chestClaimed: true, chestReward: { points: 120, fragment: true, freeze: true } })} />,
    );
    expect(html.match(/data-game-reward/g)).toHaveLength(3);
    expect(text(html)).toContain('+120 étincelles');
    expect(html).not.toContain('data-game-chest-open');
  });

  test('fermé, verrouillé ou prêt : son contenu reste secret — ni montant, ni chance, ni borne (#10567)', () => {
    for (const closed of [props(), done()]) {
      const html = renderToStaticMarkup(<GameMissions {...closed} />);
      expect(html).not.toContain('data-game-chest-today');
      expect(html).not.toContain('data-game-chest-bonus');
      expect(html).not.toContain('data-game-reward');
      const page = text(html);
      expect(page).not.toMatch(/Ce coffre/);
      expect(page).not.toMatch(/chance sur/);
      expect(page).not.toMatch(/selon tes missions/);
      expect(page).not.toMatch(/Prime/);
    }
  });

  test('ouvert après #10011 : les points, la Gloire, la prime, le fragment d’étoile et le gel montent un à un', () => {
    const html = renderToStaticMarkup(
      <GameMissions {...done({ chestClaimed: true, chestReward: { points: 2083 + 244, fragment: true, freeze: true, glory: 208, bonus: 'fifth', bonusPoints: 244 } })} />,
    );
    expect(html.match(/data-game-reward/g)).toHaveLength(5);
    const page = text(html);
    expect(page).toContain('+208 de gloire');
    expect(page).toMatch(/\+2[  ]?083 étincelles/);
    expect(page).toMatch(/Présent\s:\s\+244\sétincelles, un cinquième de Meesh/);
    expect(page).toContain('Un fragment d’étoile');
    expect(html).not.toContain('data-game-chest-today');
  });

  test('dit le total de fragments d’étoile collectés, quand la passerelle le sert', () => {
    const page = text(renderToStaticMarkup(<GameMissions {...props()} starFragments={3} />));
    expect(page).toContain('3 fragments d’étoile');
    expect(renderToStaticMarkup(<GameMissions {...props()} />)).not.toContain('data-game-star-fragments');
  });

  test('en cours d’ouverture : le coffre s’ouvre déjà, le contenu est attendu', () => {
    const html = renderToStaticMarkup(<GameMissions {...done({ chestClaimed: true })} chestOpening />);
    expect(html).toContain('data-game-chest="open"');
    expect(html).toMatch(/data-game-chest-state="opening"/);
  });
});

describe('avant le niveau 5', () => {
  test('les missions se disent verrouillées, avec la marche à franchir', () => {
    const page = text(renderToStaticMarkup(<GameMissions {...props({ score: 100, levelRecord: null, missions: [] })} />));
    expect(page).toContain('Le rêve s’ouvre au niveau 5.');
    expect(page).not.toContain('tu es au niveau');
    expect(page).toContain('Requis 5');
    expect(page).not.toContain('Il manque');
    expect(page).not.toContain('Ouvrir l’Offrande');
  });

  const firstDream = (completed: boolean) => {
    const [easy] = gameFactsFixture().missions;
    return props({ score: 1_900, levelRecord: null, missions: [{ ...easy!, progress: completed ? easy!.target : 1, completedAt: completed ? '2026-10-05T08:00:00.000Z' : null }] });
  };

  test('le premier Rêve se joue : un acte, et les étincelles qui manquent avant le Rêve complet (#17370)', () => {
    const page = text(renderToStaticMarkup(<GameMissions {...firstDream(false)} />));
    expect(page).toContain('Envoyer 5 messages');
    expect(page).toContain('Acte I');
    expect(page).not.toContain('Acte II');
    expect(page).toContain('Ton premier rêve complet arrive dans 600 étincelles');
    expect(page).not.toContain('Le rêve s’ouvre au niveau 5');
  });

  test('le premier Rêve ne propose pas de changer son acte (#17370)', () => {
    const html = renderToStaticMarkup(<GameMissions {...firstDream(false)} />);
    expect(html).not.toContain('data-game-spend-reroll');
    expect(text(html)).not.toContain('Changer');
  });

  test('son acte fait, l’Offrande du premier Rêve s’ouvre (#17370)', () => {
    const page = text(renderToStaticMarkup(<GameMissions {...firstDream(true)} />));
    expect(page).toContain('Ouvrir l’Offrande');
  });
});

/**
 * LE MINUTEUR DES MISSIONS DU JOUR (#9539) — « CHAQUE carte de mission porte un minuteur jusqu'à la fin de sa
 * plage » : celle d'une mission du jour est son jour (minuit local). Passé la fin, la carte dit « Terminée » ou
 * « Manquée » et le bouton « Changer » disparaît — à l'identique d'iOS (`GameMissionClock`).
 */
describe('le minuteur des missions du jour', () => {
  const at = (date: Date): string => renderToStaticMarkup(<GameMissions {...props()} now={date} />);
  const card = (html: string, id: string): string => {
    const from = html.slice(html.indexOf(`data-game-mission="${id}"`));
    return from.slice(0, from.indexOf('</li>'));
  };

  test('une mission à faire dit ce qu’il reste jusqu’à la fin du jour, heures ET minutes', () => {
    const html = at(new Date(2026, 9, 5, 22, 30));
    expect(text(card(html, 'm-medium'))).toContain('Se termine dans 1 h 30 min');
    expect(text(card(html, 'm-hard'))).toContain('Se termine dans 1 h 30 min');
  });

  test('une mission déjà faite n’a pas de décompte', () => {
    expect(card(at(new Date(2026, 9, 5, 22, 30)), 'm-easy')).not.toContain('data-game-mission-timer');
  });

  test('passé minuit : « Manquée » pour celles qui restaient, « Terminée » pour celle qui était faite, plus de décompte', () => {
    const html = at(new Date(2026, 9, 6, 0, 0));
    expect(text(card(html, 'm-medium'))).toContain('Manqué');
    expect(text(card(html, 'm-hard'))).toContain('Manqué');
    expect(text(card(html, 'm-easy'))).toContain('Réalisé');
    expect(html).not.toContain('data-game-mission-timer');
  });

  test('passé minuit, l’action disparaît : aucun bouton « Changer »', () => {
    expect(at(new Date(2026, 9, 5, 23, 59))).toContain('data-game-reroll');
    expect(at(new Date(2026, 9, 6, 0, 0))).not.toContain('data-game-reroll');
  });

  test('un jour illisible (ancien serveur) : la carte reste celle d’avant, avec son action et sans minuteur', () => {
    const base = props();
    const html = renderToStaticMarkup(<GameMissions {...base} missions={{ ...base.missions, dayKey: 'demain' }} now={new Date(2026, 9, 9)} />);
    expect(html).toContain('data-game-reroll');
    expect(html).not.toContain('data-game-mission-timer');
    expect(text(html)).not.toContain('Manqué');
  });
});

/**
 * LA MISSION PERSONNELLE (#9539) — une mission de plus, servie à côté des trois du jour, avec sa PLAGE. La
 * carte porte un minuteur jusqu'à la fin de la plage ; passée la fin, elle dit « Terminée » ou « Manquée » et
 * l'action disparaît.
 */
describe('la mission personnelle du jour', () => {
  const personal = (patch: Record<string, unknown> = {}) => {
    const base = props();
    return {
      ...base,
      missions: {
        ...base.missions,
        personal: {
          id: 'm-perso',
          difficulty: 'easy' as const,
          templateKey: 'send-texts',
          signal: 'axis:chat.message',
          prism: false,
          target: 5,
          progress: 2,
          reward: 40,
          glory: 0,
          completedAt: null,
          startsAt: '2026-10-06T18:00:00.000Z',
          endsAt: '2026-10-06T20:00:00.000Z',
          state: 'active' as const,
          ...patch,
        },
      },
    };
  };
  const view = (now: string, patch: Record<string, unknown> = {}): string =>
    text(renderToStaticMarkup(<GameMissions {...personal(patch)} now={new Date(now)} />));

  test('sans mission personnelle (ancien serveur), aucune carte de plus', () => {
    expect(renderToStaticMarkup(<GameMissions {...props()} />)).not.toContain('data-game-personal');
  });

  test('en cours : le minuteur dit combien il reste jusqu’à la fin de la plage', () => {
    expect(view('2026-10-06T18:30:00.000Z')).toContain('Se termine dans 1 h 30 min');
    expect(view('2026-10-06T18:01:00.000Z')).toContain('Se termine dans 1 h 59 min');
    expect(view('2026-10-06T19:00:00.000Z')).toContain('Se termine dans 1 h ');
    expect(view('2026-10-06T19:30:00.000Z')).toContain('Se termine dans 30 min');
  });

  test('à venir : le minuteur dit dans combien de temps la plage s’ouvre', () => {
    expect(view('2026-10-06T16:00:00.000Z', { state: 'upcoming' })).toContain('Commence dans 2 h');
  });

  const hours = personalWindowLabel({ startsAt: '2026-10-06T18:00:00.000Z', endsAt: '2026-10-06T20:00:00.000Z', language: 'fr' })!;

  test('la carte dit sa plage, à l’heure du lecteur : avant, pendant et après (#21268)', () => {
    for (const now of ['2026-10-06T16:00:00.000Z', '2026-10-06T18:30:00.000Z', '2026-10-06T20:30:00.000Z']) {
      expect(view(now)).toContain(`De ${hours.start} à ${hours.end}`);
    }
  });

  test('faite, elle ne rappelle plus sa plage', () => {
    expect(view('2026-10-06T18:45:00.000Z', { completedAt: '2026-10-06T18:40:00.000Z', progress: 5, state: 'completed' })).not.toContain(`De ${hours.start}`);
  });

  describe('un geste qui ne compte pas le dit (#21268)', () => {
    const withNotice = (now: string, ago: number, patch: Record<string, unknown> = {}): string =>
      text(renderToStaticMarkup(<GameMissions {...personal(patch)} now={new Date(now)} personalOutsideAt={new Date(now).getTime() - ago} />));
    const notice = `Hors plage : ce geste ne compte qu’entre ${hours.start} et ${hours.end}.`;

    test('avant la plage, juste après le geste', () => {
      expect(withNotice('2026-10-06T16:00:00.000Z', 3_000)).toContain(notice);
    });

    test('après la plage aussi', () => {
      expect(withNotice('2026-10-06T21:00:00.000Z', 3_000)).toContain(notice);
    });

    test('jamais pendant la plage, ni une fois l’avis passé', () => {
      expect(withNotice('2026-10-06T18:30:00.000Z', 3_000)).not.toContain('Hors plage');
      expect(withNotice('2026-10-06T16:00:00.000Z', 120_000)).not.toContain('Hors plage');
    });

    test('l’avis est annoncé aux lecteurs d’écran', () => {
      const html = renderToStaticMarkup(<GameMissions {...personal()} now={new Date('2026-10-06T16:00:00.000Z')} personalOutsideAt={new Date('2026-10-06T15:59:58.000Z').getTime()} />);
      expect(html).toContain('data-game-personal-outside=""');
      expect(html).toContain('role="status"');
    });
  });

  test('la plage passée sans la faire : « Manquée », plus de minuteur', () => {
    const html = view('2026-10-06T20:00:00.000Z');
    expect(html).toContain('Manqué');
    expect(html).not.toContain('Se termine dans');
  });

  test('faite : « Terminée », y compris une fois la plage passée', () => {
    expect(view('2026-10-06T18:45:00.000Z', { completedAt: '2026-10-06T18:40:00.000Z', progress: 5, state: 'completed' })).toContain('Réalisé');
    expect(view('2026-10-06T23:00:00.000Z', { completedAt: '2026-10-06T18:40:00.000Z', progress: 5, state: 'completed' })).toContain('Réalisé');
  });

  test('un titre, un avancement, une récompense : comme les missions du jour', () => {
    const html = view('2026-10-06T18:30:00.000Z');
    expect(html).toContain('Envoyer 5 messages');
    expect(html).toContain('2 / 5');
    expect(html).toContain('+40 étincelles');
  });

  test('c’est une carte de plus dans la liste, jamais une mission du jour de moins', () => {
    const html = renderToStaticMarkup(<GameMissions {...personal()} now={new Date('2026-10-06T18:30:00.000Z')} />);
    expect(html.match(/data-game-mission="/g)).toHaveLength(3);
    expect(html.match(/data-game-personal="/g)).toHaveLength(1);
  });

  test('aucun bouton « Changer » sur la mission personnelle : on ne la tire pas deux fois', () => {
    const html = renderToStaticMarkup(<GameMissions {...personal()} now={new Date('2026-10-06T18:30:00.000Z')} />);
    const card = html.slice(html.indexOf('data-game-personal='));
    expect(card.slice(0, card.indexOf('</li>'))).not.toContain('data-game-reroll');
  });

  test('sans horloge injectée, la carte lit l’heure : une plage d’hier est manquée', () => {
    const html = text(renderToStaticMarkup(<GameMissions {...personal({ startsAt: '2020-01-01T18:00:00.000Z', endsAt: '2020-01-01T20:00:00.000Z' })} now={undefined} />));
    expect(html).toContain('Manqué');
  });

  describe('le minuteur ne coûte rien hors écran', () => {
    const live = { open: 0 };
    const realSet = globalThis.setInterval;
    const realClear = globalThis.clearInterval;
    const visibility = (state: 'visible' | 'hidden') => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
    };
    const future = () => personal({ startsAt: new Date(Date.now() - 600_000).toISOString(), endsAt: new Date(Date.now() + 3_600_000).toISOString() });
    const mountLive = (patch: ReturnType<typeof future>) => mount(<GameMissions {...patch} now={undefined} />);

    afterEach(() => {
      globalThis.setInterval = realSet;
      globalThis.clearInterval = realClear;
      unmountAll();
      visibility('visible');
      live.open = 0;
    });
    const spy = () => {
      globalThis.setInterval = ((handler: () => void, ms?: number) => {
        live.open += 1;
        return realSet(handler, ms);
      }) as typeof setInterval;
      globalThis.clearInterval = ((id: Parameters<typeof clearInterval>[0]) => {
        live.open -= 1;
        realClear(id);
      }) as typeof clearInterval;
    };

    test('un seul intervalle tant que la plage court et que la vue est visible', async () => {
      spy();
      await mountLive(future());
      expect(live.open).toBe(1);
    });

    test('onglet caché : plus aucun intervalle ; de retour : il repart', async () => {
      spy();
      await mountLive(future());
      visibility('hidden');
      expect(live.open).toBe(0);
      visibility('visible');
      expect(live.open).toBe(1);
    });

    test('plage finie : aucun intervalle ne s’ouvre', async () => {
      spy();
      await mountLive(personal({ startsAt: '2020-01-01T18:00:00.000Z', endsAt: '2020-01-01T20:00:00.000Z' }));
      expect(live.open).toBe(0);
    });
  });
});

/** LA FIN DE MISSION SE PHOTOGRAPHIE (#10816) : une mission personnelle accomplie propose sa carte, gravée au pseudo. */
describe('la photo de fin de mission', () => {
  const done = (onPhotoMission?: (mission: { readonly id: string; readonly templateKey: string; readonly target: number }) => void) => {
    const base = props();
    const personal = {
      id: 'm-perso',
      difficulty: 'easy' as const,
      templateKey: 'send-texts',
      signal: 'axis:chat.message',
      prism: false,
      target: 5,
      progress: 5,
      reward: 40,
      glory: 0,
      completedAt: '2026-10-06T18:40:00.000Z',
      startsAt: '2026-10-06T18:00:00.000Z',
      endsAt: '2026-10-06T20:00:00.000Z',
      state: 'completed' as const,
    };
    return { ...base, missions: { ...base.missions, personal }, ...(onPhotoMission === undefined ? {} : { onPhotoMission }) };
  };

  test('accomplie : un bouton « Photographier » nommé par la mission', () => {
    const html = renderToStaticMarkup(<GameMissions {...done(() => undefined)} now={new Date('2026-10-06T19:00:00.000Z')} />);
    expect(html).toContain('data-mission-photo="m-perso"');
    expect(html).toMatch(/aria-label="Photographier — [^"]+"/);
  });

  test('sans hôte de photo, ou pas encore accomplie : aucun bouton', () => {
    expect(renderToStaticMarkup(<GameMissions {...done()} now={new Date('2026-10-06T19:00:00.000Z')} />)).not.toContain('data-mission-photo');
    const base = done(() => undefined);
    const pending = { ...base, missions: { ...base.missions, personal: { ...base.missions.personal, completedAt: null, progress: 2, state: 'active' as const } } };
    expect(renderToStaticMarkup(<GameMissions {...pending} now={new Date('2026-10-06T19:00:00.000Z')} />)).not.toContain('data-mission-photo');
  });

  test('le bouton est LE bouton photo du jeu : un verre du kit sur la carte, glyphe caméra (#25400)', async () => {
    const host = await mount(<GameMissions {...done(() => undefined)} now={new Date('2026-10-06T19:00:00.000Z')} />);
    const button = host.querySelector<HTMLElement>('[data-mission-photo]');
    expect(button?.hasAttribute('data-game-photo-button')).toBe(true);
    expect(button?.className ?? '').toContain('kit-btn');
    expect(button?.getAttribute('data-glass-tone')).toBe('theme');
  });

  test('le toucher remet la mission à l’hôte', async () => {
    const taken: string[] = [];
    const host = await mount(<GameMissions {...done((mission) => taken.push(`${mission.id}:${mission.templateKey}:${mission.target}`))} now={new Date('2026-10-06T19:00:00.000Z')} />);
    await click(host.querySelector<HTMLElement>('[data-mission-photo]'));
    expect(taken).toEqual(['m-perso:send-texts:5']);
  });
});

describe('les gestes de la fiche Rêve sont des boutons de verre du kit, et ils répondent (#25400)', () => {
  const done = (patch: Parameters<typeof gameBlockFixture>[0] = {}) => {
    const items = gameBlockFixture().missions.items.map((m) => ({ ...m, progress: m.target, completedAt: '2026-10-05T10:00:00.000Z' }));
    return props({ missions: items, ...patch });
  };

  test('« Ouvrir » est un bouton de verre du kit, à la teinte chaude', async () => {
    const host = await mount(<GameMissions {...done()} />);
    const open = host.querySelector('[data-game-chest-open]');
    expect(open?.getAttribute('data-kit-button')).toBe('');
    expect(open?.getAttribute('data-kind')).toBe('glass');
  });

  test('pendant l’ouverture, le bouton reste et dit qu’il travaille ; le coffre rebondit au geste, sans se remonter', async () => {
    const played = recordRebounds();
    const host = await mount(<GameMissions {...done()} />);
    const disk = host.querySelector('[data-game-chest-disk]');
    await rerender(host, <GameMissions {...done()} chestOpening />);
    played.restore();
    expect(host.querySelector('[data-game-chest-open]')?.getAttribute('aria-busy')).toBe('true');
    expect(host.querySelector('[data-game-chest-disk]')).toBe(disk);
    expect(played.targets).toContain(disk as Element);
    expect(host.querySelector('[data-game-pop]')).toBeNull();
  });

  test('l’Offrande ouverte : la ligne qui remplace le bouton prend le focus', async () => {
    const host = await mount(<GameMissions {...done()} />);
    host.querySelector<HTMLElement>('[data-game-chest-open]')?.focus();
    await rerender(host, <GameMissions {...done({ chestClaimed: true, chestReward: { points: 120, fragment: true, freeze: true } })} />);
    expect(document.activeElement).toBe(host.querySelector('[data-game-chest-claimed]'));
  });

  test('« Changer » est un bouton de verre du kit qui garde son nom complet', async () => {
    const host = await mount(<GameMissions {...props()} />);
    const reroll = host.querySelector('[data-game-reroll]');
    expect(reroll?.getAttribute('data-kit-button')).toBe('');
    expect(reroll?.getAttribute('data-kind')).toBe('glass');
    expect(reroll?.getAttribute('aria-label')).toContain('1 Meesh');
  });

  test('pendant le changement, le bouton dit qu’il travaille ; la remplaçante entre en scène', async () => {
    const host = await mount(<GameMissions {...props()} />);
    expect(host.querySelector('[data-game-mission-arrival]')).toBeNull();
    await rerender(host, <GameMissions {...props({}, { pendingRerollId: 'm-medium' })} />);
    expect(host.querySelector('[data-game-mission="m-medium"] [data-game-reroll]')?.getAttribute('aria-busy')).toBe('true');
    const items = gameBlockFixture().missions.items.map((m) => (m.id === 'm-medium' ? { ...m, id: 'm-new' } : m));
    await rerender(host, <GameMissions {...props({ missions: items })} />);
    expect(host.querySelector('[data-game-mission="m-new"]')?.hasAttribute('data-game-mission-arrival')).toBe(true);
    expect(host.querySelectorAll('[data-game-mission-arrival]')).toHaveLength(1);
  });

  test('le prix du changement n’est dit qu’une fois : sur le bouton, et la ligne de dépense garde son nom pour le lecteur d’écran', () => {
    const html = renderToStaticMarkup(<GameMissions {...props()} />);
    const spend = html.slice(html.indexOf('data-game-spend-reroll'));
    expect(spend).toMatch(/^data-game-spend-reroll=""[^>]*role="group"[^>]*aria-label="[^"]+"/);
    expect(text(spend.slice(spend.indexOf('>') + 1)).trim().startsWith('Changer')).toBe(false);
  });
});

const glidingGauges = (html: string): readonly { readonly glides: boolean; readonly jumps: boolean }[] => {
  const host = document.createElement('div');
  host.innerHTML = html;
  return [...host.querySelectorAll('[role="progressbar"]')].map((bar) => ({
    glides: bar.querySelector('[data-game-gauge-fill]') !== null,
    jumps: /width:\s*\d/.test(bar.innerHTML),
  }));
};

describe('le Rêve : chaque jauge glisse depuis sa valeur d’avant, jamais un saut de largeur (#25400)', () => {
  test('toutes les jauges sont la jauge du jeu, translatée', () => {
    const gauges = glidingGauges(renderToStaticMarkup(<GameMissions {...props()} />));
    expect(gauges.length).toBeGreaterThan(0);
    for (const gauge of gauges) expect(gauge).toEqual({ glides: true, jumps: false });
  });
});
