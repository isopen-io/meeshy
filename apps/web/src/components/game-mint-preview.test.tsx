import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { gameBlockFixture } from '@/lib/api/game-fixture';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { GameMintPreview, ceremonyGlory } from './game-mint-preview';
import { GLORY_POINTS } from '@meeshy/shared/utils/game/glory';
import { translateGame } from '@/lib/i18n-game-catalog';
import { formatCount } from '@/lib/view/game-copy';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, click } = createActMounter();

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/me/progression' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
afterEach(unmountAll);

const props = (patch: Parameters<typeof gameBlockFixture>[0] = {}, extra: Partial<Parameters<typeof GameMintPreview>[0]> = {}) => {
  const game = gameBlockFixture(patch);
  return {
    mint: game.mint,
    held: game.level.score,
    online: true,
    minting: false,
    celebration: null,
    onMint: () => undefined,
    ...extra,
  } satisfies Parameters<typeof GameMintPreview>[0];
};

const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

/**
 * LE CADRE DE LA FRAPPE (#9537 ; épopée § 5, #11178) — la scène sur toute la largeur, « La Meesh n° 4 », UNE phrase
 * où le prix paraît une fois avec ta lumière, le bouton qui porte la gloire, une phrase de Mee. Aucun calcul : ni ce
 * qui restera, ni le niveau d'après, ni prix de base.
 */
describe('une frappe possible', () => {
  const html = renderToStaticMarkup(<GameMintPreview {...props()} />);
  const page = text(html);

  test('une ligne de titre : le numéro de la prochaine pièce', () => {
    expect(page).toContain('La Meesh n° 4');
  });

  test('le prix paraît UNE fois, dans une phrase qui dit aussi ta lumière', () => {
    expect(html).toMatch(/data-game-mint-sentence=""[^>]*>Elle fige 1\s221\sétincelles de ta lumière, qui en compte /);
    expect(page.split('1 221').length - 1).toBe(1);
  });

  test('une action, un seul bouton, qui nomme Mee et Meo', () => {
    expect(html.match(/data-game-mint-action/g)).toHaveLength(1);
    expect(page).toContain('Frapper avec Mee et Meo');
  });

  test('la gloire se lit en légende SOUS le bouton, qui garde son titre entier, et rien ne promet le niveau d’après : aucun calcul (#11178)', () => {
    const sparks = { pocket: 40_000, cycle: 90_000, lifetime: 250_000, debt: 0 };
    const spending = renderToStaticMarkup(<GameMintPreview {...props({ score: sparks.pocket, debitablePoints: sparks.pocket, sparks })} />);
    expect(spending).toMatch(new RegExp(`data-game-mint-action=""[\\s\\S]*data-game-mint-glory=""[^>]*aria-hidden="true"[^>]*><span data-fact="mint_glory">\\+${formatCount(GLORY_POINTS.mint, 'fr')} de gloire<`));
    expect(spending).not.toContain('kit-button__trailing');
    expect(spending).toMatch(/class="kit-button__title">Frapper avec Mee et Meo</);
    expect(spending).not.toContain('data-game-mint-impact');
    expect(text(spending)).not.toContain('→');
    expect(text(spending)).not.toMatch(/badge|Restera|Après/i);
  });

  test('aucun tableau de lignes', () => {
    expect(html).not.toContain('<dl');
    expect(page).not.toContain('Vent arrière');
  });

  test('Mee et Meo sont sur la scène de frappe', () => {
    expect(html).toContain('data-game-mint-scene');
    expect(html).toContain('data-game-actor="mee"');
    expect(html).toContain('data-game-actor="meo"');
  });

  test('frapper est un bouton de verre du kit, à la teinte chaude, qui dit aussi sa gloire au lecteur d’écran (#25400)', () => {
    const html = renderToStaticMarkup(<GameMintPreview {...props()} />);
    expect(html).toMatch(/data-kit-button=""[^>]*data-kind="glass"[^>]*aria-label="[^"]*gloire"[^>]*data-game-mint-action=""/);
  });

  test('frapper est un verre de thème teinté, jamais la dalle neutre d’un fond de média (#25400)', () => {
    const html = renderToStaticMarkup(<GameMintPreview {...props()} />);
    expect(html).toMatch(/data-glass-tone="theme"[^>]*data-kit-button=""[^>]*data-kind="glass"[^>]*data-kit-button-tinted=""[^>]*data-game-mint-action=""/);
  });

  test('le toucher frappe', async () => {
    let minted = 0;
    const host = await mount(<GameMintPreview {...props({}, { onMint: () => (minted += 1) })} />);
    await click(host.querySelector('[data-game-mint-action]'));
    expect(minted).toBe(1);
  });

  test('en cours : le bouton s’occupe et ne se laisse pas retoucher', () => {
    const busy = renderToStaticMarkup(<GameMintPreview {...props({}, { minting: true })} />);
    expect(busy).toMatch(/aria-busy="true"[^>]*data-game-mint-action=""/);
    expect(busy).toContain('data-kit-button-busy');
    expect(text(busy)).toContain('Frappe en cours');
  });

  test('hors ligne : la frappe attend la connexion, et le dit', () => {
    const offline = renderToStaticMarkup(<GameMintPreview {...props({}, { online: false })} />);
    expect(offline).toMatch(/aria-disabled="true"[^>]*data-game-mint-action=""/);
    expect(text(offline)).toContain('Hors ligne');
  });

  test('l’échec se lit sous le bouton', () => {
    expect(renderToStaticMarkup(<GameMintPreview {...props({}, { error: 'La frappe n’a pas abouti.' })} />)).toContain('role="alert"');
  });
});

describe('avant le geste, ce que la frappe fige (#9705, #11178)', () => {
  test('ta lumière et le prix, en une phrase — jamais ce qui restera', () => {
    const page = text(renderToStaticMarkup(<GameMintPreview {...props({ score: 5000, debitablePoints: 5000 })} />));
    expect(page).toContain('Elle fige 1 221 étincelles de ta lumière, qui en compte 5 000.');
    expect(page).not.toContain('3 779');
    expect(page).not.toContain('Après');
  });

  test('TOUT est dépensable (porteur 2026-10-16) : plus de « points à convertir », une seule poche — le manque se dit avec son but', () => {
    const page = text(renderToStaticMarkup(<GameMintPreview {...props({ score: 600, debitablePoints: 600 })} />));
    expect(page).toContain('qui en compte 600.');
    expect(page).not.toMatch(/convertir/i);
    expect(page).toContain('Il en manque encore 621 pour la frapper.');
  });
});

describe('la phrase de Mee, sous l’action', () => {
  test('une pièce d’argent : Mee dit la prochaine pièce d’or', () => {
    const html = renderToStaticMarkup(<GameMintPreview {...props()} />);
    expect(text(html)).toContain('La n° 100 sera d’or.');
    expect(html).toContain('data-fact="mint_next_special"');
  });

  test('la centième : Mee dit qu’elle sera d’or', () => {
    expect(text(renderToStaticMarkup(<GameMintPreview {...props({ mintedLifetime: 99, score: 20_000, debitablePoints: 20_000 })} />))).toContain('Celle-ci sera d’or');
  });

  test('une frappe pas encore possible : Mee donne envie d’y revenir', () => {
    expect(text(renderToStaticMarkup(<GameMintPreview {...props({ score: 600, debitablePoints: 600 })} />))).toContain('Encore un peu de lumière, et on frappe ensemble.');
  });
});

describe('une frappe pas encore possible : pas de bouton grisé', () => {
  const html = renderToStaticMarkup(<GameMintPreview {...props({ score: 600, debitablePoints: 600 })} />);

  test('aucun bouton', () => {
    expect(html).not.toContain('data-game-mint-action');
  });

  test('ce qu’il manque, en une ligne, et le prix de la prochaine, une fois', () => {
    expect(text(html)).toContain('Il en manque encore 621 pour la frapper.');
    expect(text(html)).not.toContain('Restera');
    expect(text(html)).toContain('Elle fige 1 221 étincelles de ta lumière');
  });

  test('aucune puce de coût ne se promet', () => {
    expect(html).not.toContain('data-game-mint-impact');
  });
});

describe('la dixième Meesh : le prix monte', () => {
  test('la 11e coûte plus, et le héros le dit', () => {
    const page = text(renderToStaticMarkup(<GameMintPreview {...props({ mintedLifetime: 10, score: 3000, debitablePoints: 3000 })} />));
    expect(page).toContain('n° 11');
    expect(page).toContain('1 587 étincelles');
  });

  test('la centième est en or', () => {
    const html = renderToStaticMarkup(<GameMintPreview {...props({ mintedLifetime: 99, score: 9000, debitablePoints: 9000 })} />);
    expect(text(html)).toContain('n° 100');
    expect(html).toContain('data-game-edition="gold"');
  });
});

describe('après la frappe', () => {
  test('la pièce frappée se dit : numéro, édition, et le lecteur d’écran l’entend', () => {
    const html = renderToStaticMarkup(<GameMintPreview {...props({}, { celebration: { number: 4, edition: 'silver', key: 1 } })} />);
    expect(html).toContain('role="status"');
    expect(text(html)).toContain('Meesh n° 4 frappée');
  });

  test('la phrase nomme l’édition DESSINÉE : le n° 247 est frappé « or », pas « argent » (#11483)', () => {
    const html = renderToStaticMarkup(<GameMintPreview {...props({}, { celebration: { number: 247, edition: 'silver', key: 1 } })} />);
    expect(text(html)).toContain(translateGame('fr', 'game.mint.minted_line', { number: '247', edition: translateGame('fr', 'game.edition.gold') }));
  });

  test('une SECONDE frappe montre la pièce en train d’être frappée, pas le numéro de la précédente', async () => {
    type Stage = { readonly strikeKey: number; readonly next: number; readonly confirmed: number | null };
    let set: (stage: Stage) => void = () => undefined;
    function Bench() {
      const [stage, setStage] = useState<Stage>({ strikeKey: 0, next: 4, confirmed: null });
      set = setStage;
      const base = props({}, { strikeKey: stage.strikeKey, celebration: stage.confirmed === null ? null : CONFIRMED[stage.confirmed] ?? null });
      return <GameMintPreview {...base} mint={{ ...base.mint, number: stage.next }} />;
    }
    const CONFIRMED: Readonly<Record<number, { number: number; edition: 'silver'; key: number }>> = { 4: { number: 4, edition: 'silver', key: 1 } };
    const host = await mount(<Bench />);
    const scene = (): string => host.querySelector('[data-game-mint-scene] [data-game-number]')?.getAttribute('data-game-number') ?? '';
    await act(async () => set({ strikeKey: 1, next: 4, confirmed: null }));
    expect(scene()).toBe('4');
    await act(async () => set({ strikeKey: 1, next: 5, confirmed: 4 }));
    expect(scene()).toBe('4');
    await act(async () => set({ strikeKey: 2, next: 5, confirmed: 4 }));
    expect(scene()).toBe('5');
  });
});

/**
 * LE LECTEUR D'ÉCRAN ENTEND LA GLOIRE DE LA FRAPPE (#20141) — la cérémonie est décorative (`aria-hidden`) : c'est la
 * ligne qui annonce la pièce qui dit, après elle, la gloire gagnée puis le pas vers le rang suivant, lus AU GESTE.
 */
describe('la gloire d’une frappe, annoncée', () => {
  const statusText = (host: HTMLElement): string => host.querySelector('[data-game-mint-minted]')?.textContent ?? '';
  const spokenOf = (host: HTMLElement): string => host.querySelector('[data-game-mint-glory-spoken]')?.textContent?.trim() ?? '';
  const settle = async () => {
    await act(async () => {
      for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    });
  };

  test('après la phrase de la pièce, dans la même annonce : la gloire gagnée puis le pas vers le rang suivant', async () => {
    const game = gameBlockFixture();
    const before = props({}, { glory: game.glory, strikeKey: 1, celebration: null });
    let set: (celebrated: boolean) => void = () => undefined;
    function Bench() {
      const [celebrated, setCelebrated] = useState(false);
      set = setCelebrated;
      return <GameMintPreview {...before} celebration={celebrated ? { number: 4, edition: 'silver', key: 1 } : null} />;
    }
    const host = await mount(<Bench />);
    await act(async () => set(true));
    await settle();
    const { mintGlorySpoken } = await import('@/lib/game/mint-glory-copy');
    const expected = mintGlorySpoken(ceremonyGlory(game.mint, game.glory), 'fr');
    expect(host.querySelector('[data-game-mint-minted]')?.getAttribute('role')).toBe('status');
    expect(spokenOf(host)).toBe(expected);
    expect(statusText(host).indexOf('Meesh n° 4 frappée')).toBeLessThan(statusText(host).indexOf(expected));
  });

  test('la gloire est celle d’AVANT le geste : la gloire rafraîchie par la frappe ne compte pas deux fois', async () => {
    const game = gameBlockFixture();
    const base = props({}, { glory: game.glory, strikeKey: 1, celebration: null });
    let set: (celebrated: boolean) => void = () => undefined;
    function Bench() {
      const [celebrated, setCelebrated] = useState(false);
      set = setCelebrated;
      const glory = celebrated ? { ...game.glory, glory: game.glory.glory + game.mint.gloryGained } : game.glory;
      return <GameMintPreview {...base} glory={glory} celebration={celebrated ? { number: 4, edition: 'silver', key: 1 } : null} />;
    }
    const host = await mount(<Bench />);
    await act(async () => set(true));
    await settle();
    const { mintGlorySpoken } = await import('@/lib/game/mint-glory-copy');
    expect(spokenOf(host)).toBe(mintGlorySpoken(ceremonyGlory(game.mint, game.glory), 'fr'));
  });

  test('sans pièce frappée, rien n’est annoncé', async () => {
    const host = await mount(<GameMintPreview {...props({}, { glory: gameBlockFixture().glory })} />);
    await settle();
    expect(host.querySelector('[data-game-mint-glory-spoken]')).toBeNull();
  });
});

/**
 * LA FRAPPE FERMÉE POUR UNE AUTRE RAISON QUE LE PRIX (porteur 2026-10-16) : une DETTE d'étincelles à rembourser, ou une
 * réserve du trésor que le rang n'ouvre pas encore. Un message clair, jamais un bouton grisé muet.
 */
describe('une frappe fermée par une dette ou par un rang', () => {
  const closed = (patch: Record<string, unknown>) => {
    const game = gameBlockFixture({ score: 90_000, debitablePoints: 90_000 });
    return { ...props({ score: 90_000, debitablePoints: 90_000 }), mint: { ...game.mint, canMint: false, missingPoints: 0, ...patch } } as Parameters<typeof GameMintPreview>[0];
  };

  test('une dette : le message dit combien, et que les prochains gains la remboursent ; aucun bouton', () => {
    const html = renderToStaticMarkup(<GameMintPreview {...closed({ blockedBy: 'debt', sparksDebt: 120 })} />);
    expect(html).toContain('data-game-mint-blocked="debt"');
    expect(text(html)).toContain('120 étincelles');
    expect(text(html)).toMatch(/dissiperont/);
    expect(html).not.toContain('data-game-mint-action');
  });

  test('une réserve fermée : le message nomme la réserve et le rang requis ; aucun bouton', () => {
    const html = renderToStaticMarkup(<GameMintPreview {...closed({ locked: { tier: 'coffre', minHeld: 100, requires: { rank: 'voix', division: 1, division5: 1 } } })} />);
    expect(html).toContain('data-game-mint-blocked="locked"');
    expect(text(html)).toContain('Coffre');
    expect(text(html)).toContain('Voix I');
    expect(html).not.toContain('data-game-mint-action');
  });

  test('la dette passe avant le rang', () => {
    const html = renderToStaticMarkup(
      <GameMintPreview {...closed({ blockedBy: 'debt', sparksDebt: 5, locked: { tier: 'coffre', minHeld: 100, requires: { rank: 'voix', division: 1, division5: 1 } } })} />,
    );
    expect(html).toContain('data-game-mint-blocked="debt"');
    expect(html).not.toContain('data-game-mint-blocked="locked"');
  });

  test('sans dette ni verrou : aucun message de blocage', () => {
    expect(renderToStaticMarkup(<GameMintPreview {...props()} />)).not.toContain('data-game-mint-blocked');
  });
});

describe('la gloire que la cérémonie reçoit (#19855)', () => {
  test('la gloire servie avant le geste et celle que l’aperçu promet', () => {
    const game = gameBlockFixture();
    expect(ceremonyGlory(game.mint, game.glory)).toEqual({ before: game.glory.glory, gained: game.mint.gloryGained, mythic: false });
  });

  test('le Mythe servi se transmet', () => {
    const game = gameBlockFixture();
    expect(ceremonyGlory(game.mint, { ...game.glory, rank: 'mythe' })?.mythic).toBe(true);
  });

  test('sans gloire servie : rien, la cérémonie reste telle qu’avant', () => {
    expect(ceremonyGlory(gameBlockFixture().mint, undefined)).toBeNull();
  });
});
