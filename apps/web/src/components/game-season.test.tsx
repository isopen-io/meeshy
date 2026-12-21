import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import type { GameSeasonBlock } from '@meeshy/shared/types/game';
import { GLORY_POINTS } from '@meeshy/shared/utils/game/glory';
import { formatCount } from '@/lib/view/game-copy';

import { gameBlockWithExtrasFixture } from '@/lib/api/game-fixture';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { recordRebounds } from '@/test-support/record-rebounds';

import { GameSeason, type GameSeasonProps } from './game-season';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, rerender, unmountAll, click } = createActMounter();

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/me/progression/saison' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
afterEach(unmountAll);

const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const season = (patch: Partial<GameSeasonBlock> = {}): GameSeasonBlock => {
  const block = gameBlockWithExtrasFixture().season;
  if (block === undefined || block === null) throw new Error('la fixture porte la saison');
  return { ...block, ...patch };
};

const props = (patch: Partial<GameSeasonProps> = {}): GameSeasonProps => ({
  season: season(),
  held: 12,
  online: true,
  claimingStep: null,
  buyingSeal: false,
  errors: {},
  onClaim: () => undefined,
  onBuySeal: () => undefined,
  ...patch,
});

/**
 * LA SAISON (#9386, conception II.7) — huit semaines, un thème, quarante étapes
 * GRATUITES, une rangée Sceau cosmétique. Rien n’y rapporte de l’argent ni ne
 * change le jeu ; l’écran dit chaque état d’étape par le texte, pas seulement
 * par la couleur.
 */
describe('une saison en cours', () => {
  const html = renderToStaticMarkup(<GameSeason {...props()} />);

  test('le numéro, la semaine, le thème nommé dans la langue, les étoiles', () => {
    const t = text(html);
    expect(t).toContain('Voyage 1 · semaine 4 sur 8');
    expect(t).toContain('Thème : Français');
    expect(t).toContain('56 pas');
  });

  test('ce qu’il manque pour l’étape suivante, et comment on gagne des étoiles', () => {
    expect(text(html)).toContain('pas jusqu’à la halte suivante');
    expect(text(html)).toContain('4 pas par halte');
  });

  test('quarante étapes, chacune lisible : réclamée, à réclamer, à venir', () => {
    expect((html.match(/data-game-season-step=/g) ?? []).length).toBe(40);
    expect(html).toContain('data-game-season-state="claimed"');
    expect(html).toContain('data-game-season-state="ready"');
    expect(html).toContain('data-game-season-state="locked"');
    expect(html).toContain('aria-label="Halte 1, réclamée, +100"');
    expect(html).toContain('aria-label="Halte 5, à réclamer, Un fragment d’étoile"');
  });

  test('les trois premières sont réclamées, les onze suivantes à réclamer, le reste à venir', () => {
    const states = [...html.matchAll(/data-game-season-state="(\w+)"/g)].map((m) => m[1]);
    expect(states.filter((s) => s === 'claimed')).toHaveLength(3);
    expect(states.filter((s) => s === 'ready')).toHaveLength(11);
    expect(states.filter((s) => s === 'locked')).toHaveLength(26);
  });

  test('la rangée Sceau : un objet toutes les quatre étapes, dix au total', () => {
    expect((html.match(/data-game-seal-mark=/g) ?? []).length).toBe(10);
  });

  test('le Sceau est cosmétique et le dit', () => {
    expect(text(html)).toContain('Sans effet sur le jeu');
  });
});

describe('réclamer', () => {
  test('le bouton nomme l’étape à réclamer et le geste part avec elle', async () => {
    const claimed: number[] = [];
    const host = await mount(<GameSeason {...props({ onClaim: (step) => claimed.push(step) })} />);
    expect(host.querySelector('[data-game-season-claim]')?.textContent).toContain('Réclamer la halte 4');
    await click(host.querySelector('[data-game-season-claim]'));
    expect(claimed).toEqual([4]);
  });

  test('toucher une étape à réclamer la réclame ; une étape à venir ne fait rien', async () => {
    const claimed: number[] = [];
    const host = await mount(<GameSeason {...props({ onClaim: (step) => claimed.push(step) })} />);
    await click(host.querySelector('[data-game-season-step="10"]'));
    await click(host.querySelector('[data-game-season-step="30"]'));
    expect(claimed).toEqual([10]);
  });

  test('hors ligne : on ne réclame pas, et on le dit', async () => {
    const host = await mount(<GameSeason {...props({ online: false })} />);
    expect(host.querySelector<HTMLButtonElement>('[data-game-season-step="4"]')?.disabled).toBe(true);
    expect(host.textContent).toContain('Hors ligne');
  });

  test('une réclamation en vol rend le bouton occupé', async () => {
    const host = await mount(<GameSeason {...props({ claimingStep: 4 })} />);
    expect(host.querySelector('[data-game-season-claim]')?.getAttribute('aria-busy')).toBe('true');
  });

  test('un refus de la passerelle se lit', () => {
    expect(text(renderToStaticMarkup(<GameSeason {...props({ errors: { claim: 'Cette halte est déjà réclamée.' } })} />))).toContain('déjà réclamée');
  });

  test('tout est réclamé : plus de bouton', () => {
    const all = Array.from({ length: 14 }, (_, i) => i + 1);
    const html = renderToStaticMarkup(<GameSeason {...props({ season: season({ claimedSteps: all, nextReward: null }) })} />);
    expect(html).not.toContain('data-game-season-claim');
  });
});

describe('le Sceau', () => {
  test('acheter : le prix en Meeshes, le geste part', async () => {
    let bought = 0;
    const host = await mount(<GameSeason {...props({ onBuySeal: () => (bought += 1) })} />);
    await click(host.querySelector('[data-game-seal-buy]'));
    expect(bought).toBe(1);
    expect(host.querySelector('[data-game-seal-buy]')?.textContent?.trim()).toBe('Prendre le Sceau');
    expect(text(host.innerHTML)).toContain('Il faut 10 Meeshes');
  });

  test('pas assez de Meeshes : le bouton se tait en disant combien il manque', async () => {
    const host = await mount(<GameSeason {...props({ held: 3 })} />);
    expect(host.querySelector('[data-game-seal-buy]')?.getAttribute('aria-disabled')).toBe('true');
    const page = text(host.innerHTML);
    expect(page).toContain('Tu as 3 Meeshes');
    expect(page).toContain('Il faut 10 Meeshes');
    expect(page).not.toContain('Il manque');
  });

  test('avant l’achat : les Meeshes en poche et le prix — jamais ce qui restera (#9705, #11178)', () => {
    const page = text(renderToStaticMarkup(<GameSeason {...props({ held: 12 })} />));
    expect(page).toContain('Tu as 12 Meeshes');
    expect(page).not.toMatch(/(?<!\d)2 Meeshes/);
  });

  test('déjà possédé : on le dit, plus d’achat', () => {
    const html = renderToStaticMarkup(<GameSeason {...props({ season: season({ sealOwned: true }) })} />);
    expect(text(html)).toContain('Tu as le Sceau de ce voyage.');
    expect(html).not.toContain('data-game-seal-buy');
  });
});

describe('les autres états', () => {
  test('parcours terminé : la coupe, le badge daté et la Gloire', () => {
    const done = season({ steps: 40, stars: 160, completed: true, starsToNext: 0, progress: 1, claimedSteps: Array.from({ length: 40 }, (_, i) => i + 1), nextReward: null });
    // #9674 — la Gloire dite est celle que le serveur verse (`GLORY_POINTS.season`), jamais un nombre recopié.
    expect(text(renderToStaticMarkup(<GameSeason {...props({ season: done })} />)).replace(/\s/g, ' ')).toContain(
      `une coupe, une médaille datée et ${formatCount(GLORY_POINTS.season, 'fr').replace(/\s/g, ' ')} de gloire`,
    );
  });

  test('aucune saison ouverte : on dit que la prochaine arrive', () => {
    expect(text(renderToStaticMarkup(<GameSeason {...props({ season: null })} />))).toContain('Aucun voyage n’est en cours');
  });

  test('avant le lundi 21 décembre 2026 : la saison 1 s’annonce, avec son thème, jamais un vide (#10014)', () => {
    const upcoming = { number: 1, themeKey: 'language:fr', startDay: '2026-12-21', endDay: '2027-02-14' };
    // #25246 — « avant » se fige, sans quoi l'horloge réelle finit par dépasser cette date et le
    // témoin échoue sans régression du code produit (fermeture de la semaine, dimanche 20 h).
    const moment = { dayKey: '2026-12-01', minuteOfDay: 600 };
    const html = renderToStaticMarkup(<GameSeason {...props({ season: null, upcoming, moment })} />);
    expect(html).toContain('data-game-season-upcoming="2026-12-21"');
    expect(text(html)).toContain('Le voyage 1 part le 21 décembre 2026');
    expect(text(html)).not.toContain('Aucun voyage n’est en cours');
    expect(html).not.toContain('data-game-season-step=');
  });
});

describe('réclamer et prendre le Sceau répondent au geste (#25400)', () => {
  test('« Réclamer » et « Prendre le Sceau » sont des boutons de verre du kit, sur toute la largeur', async () => {
    const host = await mount(<GameSeason {...props()} />);
    for (const marker of ['data-game-season-claim', 'data-game-seal-buy']) {
      const button = host.querySelector(`[${marker}]`);
      expect({ marker, kit: button?.getAttribute('data-kit-button'), kind: button?.getAttribute('data-kind'), width: button?.getAttribute('data-width') }).toEqual({ marker, kit: '', kind: 'glass', width: 'fill' });
    }
  });

  test('une étape qui passe à « réclamée » rebondit, elle seule, sans s’éteindre', async () => {
    const played = recordRebounds();
    const host = await mount(<GameSeason {...props()} />);
    expect(played.targets).toEqual([]);
    const before = season();
    await rerender(host, <GameSeason {...props({ season: { ...before, claimedSteps: [...before.claimedSteps, 4] } })} />);
    played.restore();
    expect(played.targets.map((node) => node.getAttribute('data-game-season-step'))).toEqual(['4']);
    expect(played.frames[0]?.every((frame) => !('opacity' in frame))).toBe(true);
    expect(host.querySelector('[data-game-season-step] [data-game-pop], [data-game-season-step][data-game-pop]')).toBeNull();
  });

  test('l’étape réclamée au clavier garde le focus : le rebond ne remonte pas le bouton', async () => {
    const played = recordRebounds();
    const host = await mount(<GameSeason {...props()} />);
    const step = host.querySelector<HTMLButtonElement>('[data-game-season-step="4"]');
    step?.focus();
    const before = season();
    await rerender(host, <GameSeason {...props({ season: { ...before, claimedSteps: [...before.claimedSteps, 4] } })} />);
    played.restore();
    const after = host.querySelector('[data-game-season-step="4"]');
    expect({ same: after === step, focused: document.activeElement === after, rebounded: played.targets.includes(after as Element) }).toEqual({ same: true, focused: true, rebounded: true });
  });

  test('réclamer de nouveau une étape rendue à « prête » rejoue le rebond sur le même bouton', async () => {
    const played = recordRebounds();
    const host = await mount(<GameSeason {...props()} />);
    const before = season();
    const claimed = <GameSeason {...props({ season: { ...before, claimedSteps: [...before.claimedSteps, 4] } })} />;
    await rerender(host, claimed);
    const step = host.querySelector('[data-game-season-step="4"]');
    await rerender(host, <GameSeason {...props({ season: before })} />);
    await rerender(host, claimed);
    played.restore();
    expect(host.querySelector('[data-game-season-step="4"]')).toBe(step);
    expect(played.targets.filter((node) => node === step)).toHaveLength(2);
  });

  test('le Sceau pris : sa rangée rebondit, sans se remonter', async () => {
    const played = recordRebounds();
    const host = await mount(<GameSeason {...props()} />);
    const row = host.querySelector('[data-game-seal-row]');
    await rerender(host, <GameSeason {...props({ season: season({ sealOwned: true }) })} />);
    played.restore();
    expect(host.querySelector('[data-game-seal-row]')).toBe(row);
    expect(played.targets).toContain(row as Element);
  });

  test('pendant l’envoi, le bouton montre déjà la halte suivante, au repos et suspendu', async () => {
    const before = season();
    const host = await mount(<GameSeason {...props({ claimingStep: 4, season: { ...before, claimedSteps: [...before.claimedSteps, 4], nextReward: { step: 5, reward: { kind: 'points', amount: 100 } } } })} />);
    const button = host.querySelector('[data-game-season-claim]');
    expect(button?.textContent).toContain('Réclamer la halte 5');
    expect(button?.getAttribute('aria-busy')).toBeNull();
    expect(button?.getAttribute('aria-disabled')).toBe('true');
  });
});

describe('une halte prête se distingue d’une halte verrouillée, comme iOS (#25400)', () => {
  const html = renderToStaticMarkup(<GameSeason {...props()} />);
  const host = (): HTMLElement => {
    const node = document.createElement('div');
    node.innerHTML = html;
    return node;
  };

  test('une halte prête est teintée de la marque, une halte verrouillée reste nue', () => {
    const ready = host().querySelector<HTMLElement>('[data-game-season-state="ready"]');
    const locked = host().querySelector<HTMLElement>('[data-game-season-state="locked"]');
    expect(ready?.getAttribute('style')).toContain('background-color:color-mix(in srgb, var(--color-ios-brand) 20%, transparent)');
    expect(ready?.style.color).toBe('var(--color-ios-brand)');
    expect(locked?.getAttribute('style')).toContain('background-color:transparent');
  });

  test('une halte réclamée garde un fond plus léger que la halte prête', () => {
    const claimed = host().querySelector<HTMLElement>('[data-game-season-state="claimed"]');
    expect(claimed?.getAttribute('style')).toContain('12%');
  });
});

describe('la rangée du Sceau est UN élément (#25400)', () => {
  test('un seul arrêt clavier ouvre ses précisions ; les pastilles sont décoratives, en deux rangées de cinq', () => {
    const html = renderToStaticMarkup(<GameSeason {...props()} />);
    const host = document.createElement('div');
    host.innerHTML = html;
    const row = host.querySelector('[data-game-seal-row]');
    expect(row?.querySelectorAll('button')).toHaveLength(1);
    expect(row?.querySelector('button')?.getAttribute('aria-label')).toContain('Sceau');
    expect(row?.querySelector('ul')?.getAttribute('aria-hidden')).toBe('true');
    expect(row?.querySelector('ul')?.className).toContain('grid-cols-5');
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

describe('la Saison : chaque jauge glisse depuis sa valeur d’avant, jamais un saut de largeur (#25400)', () => {
  test('toutes les jauges sont la jauge du jeu, translatée', () => {
    const gauges = glidingGauges(renderToStaticMarkup(<GameSeason {...props()} />));
    expect(gauges.length).toBeGreaterThan(0);
    for (const gauge of gauges) expect(gauge).toEqual({ glides: true, jumps: false });
  });
});

describe('la jauge du voyage dit les haltes parcourues, comme iOS (#25400)', () => {
  test('« Halte 14 sur 40 » se lit à 35 %, même quand la halte suivante n’est pas entamée', () => {
    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(<GameSeason {...props({ season: season({ steps: 14, stepsTotal: 40, progress: 0 }) })} />);
    const bar = host.querySelector('[role="progressbar"]');
    expect({ label: bar?.getAttribute('aria-label'), now: bar?.getAttribute('aria-valuenow') }).toEqual({ label: 'Halte 14 sur 40', now: '35' });
  });
});

describe('le Sceau pris : le focus passe à la ligne qui remplace le bouton (#25400)', () => {
  test('la ligne « possédé » prend le focus', async () => {
    const host = await mount(<GameSeason {...props()} />);
    host.querySelector<HTMLElement>('[data-game-seal-buy]')?.focus();
    await rerender(host, <GameSeason {...props({ season: season({ sealOwned: true }) })} />);
    expect(document.activeElement).toBe(host.querySelector('[data-game-seal-owned]'));
  });
});
