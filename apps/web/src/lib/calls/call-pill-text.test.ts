import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';

import { callPillText, pillCompactsAudioStage, pillHasBaseRow, pillShowsCaptionsBand, pillStaysWhenChromeStowed, pillTakesBound, PILL_TEXT_MAX_WIDTH, PILL_TEXT_WIDTH_CLASS, type CallPillText } from './call-pill-text';
import { PILL_TEXT_EXIT } from './call-pill-text-exit';
import { STOW_REDUCED_MS } from './call-pill-motion';
import { IDLE, nextLayer, type CallScreenLayer } from './call-screen-layer';

/**
 * #17343 — ce que la pilule porte de TEXTE au-dessus de sa rangée de base,
 * miroir de `CallPillText` (iOS, #17473) : les sous-titres et le journal vivent
 * DANS son verre, en duo comme en groupe ; le journal s'ouvre à la place des
 * sous-titres ; (…) ouvert les GARDE (#24206, `keepsCaptionsInThePill`), une
 * option dessinée dans la pilule les remplace ; un toucher qui range la pilule
 * laisse les sous-titres dans un verre sans rangée (loi 11 de
 * `docs/product/appels-vue-finale.md`), si quelqu'un a parlé.
 */

const text = (layer: CallScreenLayer = IDLE, { captionsOn = true, chromeShown = true, hasCaptionLines = true }: { captionsOn?: boolean; chromeShown?: boolean; hasCaptionLines?: boolean } = {}) => callPillText({ captionsOn, layer, chromeShown, hasCaptionLines });

const menu: CallScreenLayer = { kind: 'menu' };
const panel = (name: 'react' | 'record' | 'people' | 'journal'): CallScreenLayer => ({ kind: 'panel', panel: name });
const mode = (name: 'effects' | 'montage'): CallScreenLayer => ({ kind: 'mode', mode: name });

describe('les sous-titres, dans la pilule', () => {
  test('au repos, sous-titres allumés : ils vivent dans le verre de la pilule', () => {
    expect(text()).toBe('captions');
  });

  test('sous-titres éteints, la pilule ne porte rien', () => {
    expect(text(IDLE, { captionsOn: false })).toBe('none');
  });
});

describe('#24206 — (…) ouvert garde les sous-titres (vecteurs de `CallPillText` d’iOS, #24197)', () => {
  test('le menu ouvert montre les sous-titres, y compris par-dessus un journal rangé', () => {
    expect(text(menu)).toBe('captions');
    expect(text(nextLayer(panel('journal'), { type: 'toggle-menu' }))).toBe('captions');
  });

  test('menu ouvert, sous-titres éteints : la pilule ne porte rien', () => {
    expect(text(menu, { captionsOn: false })).toBe('none');
    expect(text(nextLayer(panel('journal'), { type: 'toggle-menu' }), { captionsOn: false })).toBe('none');
  });

  test('refermer le menu les garde', () => {
    expect(text(nextLayer(nextLayer(IDLE, { type: 'toggle-menu' }), { type: 'toggle-menu' }))).toBe('captions');
  });

  test('une option ouverte remplace les sous-titres', () => {
    expect(text(panel('react'))).toBe('none');
    expect(text(panel('record'))).toBe('none');
    expect(text(panel('people'))).toBe('none');
  });
});

describe('le journal, à la place des sous-titres', () => {
  test('ouvert, il prend leur place', () => {
    expect(text(panel('journal'))).toBe('journal');
  });

  test('#17342 — le journal garde tout l’appel, sous-titres allumés ou non : il s’ouvre aussi sans eux', () => {
    expect(text(panel('journal'), { captionsOn: false })).toBe('journal');
  });

  test('rangé par (…), il laisse les sous-titres, et revient quand le menu se referme', () => {
    const stowed = nextLayer(panel('journal'), { type: 'toggle-menu' });
    expect(text(stowed)).toBe('captions');
    expect(text(nextLayer(stowed, { type: 'toggle-menu' }))).toBe('journal');
  });
});

describe('un toucher range la pilule : les sous-titres restent, sans rangée (loi 11)', () => {
  test('la pilule rangée laisse les sous-titres dans un verre à eux', () => {
    expect(text(IDLE, { chromeShown: false })).toBe('captionsAlone');
  });

  test('menu ou journal ouvert, la pilule rangée laisse aussi les sous-titres', () => {
    expect(text(menu, { chromeShown: false })).toBe('captionsAlone');
    expect(text(panel('journal'), { chromeShown: false })).toBe('captionsAlone');
  });

  test('#24206 — personne n’a encore parlé : barre masquée, aucun verre vide ne reste', () => {
    expect(text(IDLE, { chromeShown: false, hasCaptionLines: false })).toBe('none');
    expect(text(menu, { chromeShown: false, hasCaptionLines: false })).toBe('none');
    expect(text(panel('journal'), { chromeShown: false, hasCaptionLines: false })).toBe('none');
  });

  test('#24206 — barre visible sans phrase, la zone dit qu’elle attend', () => {
    expect(text(IDLE, { hasCaptionLines: false })).toBe('captions');
    expect(text(menu, { hasCaptionLines: false })).toBe('captions');
  });

  test('sans sous-titres, il n’y a rien à laisser', () => {
    expect(text(IDLE, { captionsOn: false, chromeShown: false })).toBe('none');
    expect(text(panel('journal'), { captionsOn: false, chromeShown: false })).toBe('none');
  });

  test('un mode (Effets, Montage) n’a pas de pilule : les sous-titres y restent dans leur verre', () => {
    expect(text(mode('effects'))).toBe('captionsAlone');
    expect(text(mode('montage'), { chromeShown: false })).toBe('captionsAlone');
    expect(text(mode('effects'), { captionsOn: false })).toBe('none');
  });
});

/**
 * G1.3 · G1.11 (#17536, miroir de `CallPillText.staysWhenChromeStowed` d'iOS, #17534) —
 * UN seul verre : la pilule rangée ne s'efface pas quand elle porte des sous-titres ; elle
 * perd sa rangée de base et se resserre autour d'eux. Jamais un second verre à côté.
 */
describe('un seul verre : la pilule rangée garde ses sous-titres (G1.3)', () => {
  test('seuls les sous-titres laissés seuls restent à l’écran quand les commandes se rangent', () => {
    expect(pillStaysWhenChromeStowed('captionsAlone')).toBe(true);
    expect((['none', 'captions', 'journal'] as const).every((text) => !pillStaysWhenChromeStowed(text))).toBe(true);
  });

  test('les sous-titres sont dans le verre : au repos, ou seuls quand la pilule est rangée', () => {
    expect(pillShowsCaptionsBand('captions')).toBe(true);
    expect(pillShowsCaptionsBand('captionsAlone')).toBe(true);
    expect(pillShowsCaptionsBand('none')).toBe(false);
    expect(pillShowsCaptionsBand('journal')).toBe(false);
  });

  test('la rangée de base se retire pour les sous-titres seuls, à chaque couche', () => {
    for (const layer of [IDLE, menu, panel('journal'), panel('react')]) {
      const stowed = text(layer, { chromeShown: false });
      expect(pillStaysWhenChromeStowed(stowed)).toBe(true);
      expect(pillHasBaseRow(stowed)).toBe(false);
    }
    expect((['none', 'captions', 'journal'] as const).every(pillHasBaseRow)).toBe(true);
  });
});

describe('une seule largeur pour le verre (P3.10)', () => {
  test('le verre qui porte du texte, et le verre des sous-titres rangés, tiennent en 560 px — sans condition de fenêtre', () => {
    expect(PILL_TEXT_MAX_WIDTH).toBe(560);
    expect(PILL_TEXT_WIDTH_CLASS).toContain(`${PILL_TEXT_MAX_WIDTH}px`);
  });
});

/**
 * #17935 (décision porteur du 2026-11-13, A) — UNE borne pour toute pilule : la pilule
 * qui a grandi (les deux rangées d'un groupe, un panneau) prend la même largeur que celle
 * qui porte du texte, en duo comme en groupe. Ouvrir (…) en groupe, sous-titres allumés,
 * ne resserre donc plus le verre : seule sa hauteur change (loi 17). Les mêmes vecteurs
 * valent pour `CallPillWidth` d'iOS et d'Android.
 */
describe('#17935 — une seule borne de 560 px pour toute pilule', () => {
  const texts: readonly CallPillText[] = ['none', 'captions', 'journal', 'captionsAlone'];

  test('au repos, sans texte, la pilule épouse sa rangée de base : aucune borne à prendre', () => {
    expect(pillTakesBound('none', false)).toBe(false);
  });

  test('la pilule qui a grandi prend la borne, qu’elle porte du texte ou non', () => {
    expect(texts.every((text) => pillTakesBound(text, true))).toBe(true);
  });

  test('la pilule qui porte du texte prend la borne, grandie ou non', () => {
    expect(texts.filter((text) => text !== 'none').every((text) => pillTakesBound(text, false))).toBe(true);
  });
});

/**
 * #17406 — RIEN NE DISPARAÎT D'UN COUP : les sous-titres repartent comme ils sont
 * venus, vers la rangée de base, en fondu. Ils se retiennent le temps de la
 * sortie ; la feuille la joue sur la même durée, par la transformation et
 * l'opacité seulement ; sous « Réduire les animations », rien ne se joue.
 */
describe('le texte repart comme il est venu (#17406)', () => {
  const css = readFileSync(new URL('../../styles/call-motion.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ');
  const block = (selector: string): string => {
    const start = css.indexOf(selector);
    return start < 0 ? '' : css.slice(start, css.indexOf('}', start));
  };
  const keyframes = (name: string): string => {
    const start = css.indexOf(`@keyframes ${name}`);
    return start < 0 ? '' : css.slice(start, css.indexOf('}\n}', start));
  };

  test('un fondu de 200 ms au plus ; sous « Réduire les animations », il attend son fondu court (loi 17.10), jamais rien', () => {
    expect(PILL_TEXT_EXIT.exitMs).toBeGreaterThan(0);
    expect(PILL_TEXT_EXIT.exitMs).toBeLessThanOrEqual(200);
    expect(PILL_TEXT_EXIT.reducedExitMs).toBe(STOW_REDUCED_MS);
  });

  test('la feuille joue la sortie sur la durée que la pilule attend, et le texte qui part reste touchable (loi 17.11)', () => {
    const leaving = block('[data-call-pill-text][data-leaving]');
    expect(leaving).toContain(`call-pill-text-out ${PILL_TEXT_EXIT.exitMs}ms`);
    expect(leaving).not.toMatch(/pointer-events:\s*none/);
  });

  test('les sous-titres qui repartent gardent la largeur du verre qui porte du texte : la pilule ne se resserre pas sous eux', () => {
    expect(block('[data-call-pill-text="captions"][data-leaving]')).toContain(`${PILL_TEXT_MAX_WIDTH}px`);
  });

  test('la sortie ne bouge que la transformation et l’opacité', () => {
    const out = keyframes('call-pill-text-out');
    expect(out).toContain('opacity: 0');
    expect([...out.matchAll(/([a-z-]+):/g)].map((match) => match[1]).filter((property) => property !== 'opacity' && property !== 'transform')).toEqual([]);
  });
});

describe('#17529 — en appel audio, le journal ouvert dans la pilule réduit l’avatar (loi 6, P9b, `compactsAudioLayout` d’iOS)', () => {
  test('seul le journal ouvert dans la pilule resserre la scène audio, sous-titres allumés ou non', () => {
    expect(pillCompactsAudioStage(text(panel('journal')))).toBe(true);
    expect(pillCompactsAudioStage(text(panel('journal'), { captionsOn: false }))).toBe(true);
  });

  test('les sous-titres, (…) ouvert par-dessus le journal et les autres options laissent l’avatar à sa taille', () => {
    expect(pillCompactsAudioStage(text())).toBe(false);
    expect(pillCompactsAudioStage(text(menu))).toBe(false);
    expect(pillHasBaseRow(text(menu))).toBe(true);
    expect(pillCompactsAudioStage(text(nextLayer(panel('journal'), { type: 'toggle-menu' })))).toBe(false);
    expect(pillCompactsAudioStage(text(panel('react')))).toBe(false);
  });

  test('la pilule rangée emporte le journal : l’avatar reprend sa taille (loi 11)', () => {
    expect(pillCompactsAudioStage(text(panel('journal'), { chromeShown: false }))).toBe(false);
  });
});
