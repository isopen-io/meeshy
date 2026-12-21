import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { ROLL_MS } from '@/lib/game/rolling';

import { detailStore } from '@/lib/view/detail-store';
import { meeshCount } from '@/lib/view/game-copy';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { GameRequirementLine, GameSpendLine } from './game-touch';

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
afterEach(() => {
  unmountAll();
  detailStore.close();
});

const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

const forAFreeze = { fact: 'spend_missing', line: (missing: string): string => `Il manque ${missing} pour prendre une Veilleuse.` } as const;

/**
 * CE QU'UN GESTE DÉPENSE, AVANT LE GESTE (#9705) — ce qu'on a, ce que ça coûte ;
 * ou, quand le solde ne suffit pas, combien il manque. Jamais ce qui restera : une
 * soustraction n'est pas un fait de la fiche (#11178, épopée § 3.3).
 */
describe('la ligne de dépense', () => {
  test('dit le solde et le prix quand le geste est possible — jamais ce qui restera', () => {
    const page = text(renderToStaticMarkup(<GameSpendLine concept="flame" held={5} cost={3} format={meeshCount} missing={forAFreeze} />));
    expect(page).toContain('Tu as 5 Meeshes');
    expect(page).toContain('Il faut 3 Meeshes');
    expect(page).not.toContain('2 Meeshes');
    expect(page).not.toContain('Il manque');
  });

  test('dit combien il manque ET pour quoi, au lieu de ce qui restera, quand le solde ne suffit pas (#10540)', () => {
    const page = text(renderToStaticMarkup(<GameSpendLine concept="flame" held={4} cost={10} format={meeshCount} missing={forAFreeze} />));
    expect(page).toContain('Tu as 4 Meeshes');
    expect(page).toContain('Il faut 10 Meeshes');
    expect(page).toContain('Il manque 6 Meeshes pour prendre une Veilleuse.');
    expect(page).not.toContain('Restera');
  });

  test('le manque peut se dire dans une autre unité que le solde (les points à convertir d’une frappe)', () => {
    const page = text(
      renderToStaticMarkup(
        <GameSpendLine
          concept="meesh"
          held={5000}
          cost={1221}
          spendable={900}
          format={(n) => `${n} pts`}
          formatMissing={(n) => `${n} à convertir`}
          between={{ fact: 'convertible', label: 'À convertir', value: '900 pts' }}
          missing={{ fact: 'mint_missing', line: (missing) => `Il manque ${missing} à ta lumière pour frapper la Meesh n° 4.` }}
        />,
      ),
    );
    expect(page).toContain('Tu as 5000 pts');
    expect(page).toContain('À convertir 900 pts');
    expect(page).toContain('Il manque 321 à convertir à ta lumière pour frapper la Meesh n° 4.');
  });

  test('ce qu’il manque se touche et ouvre SES précisions', async () => {
    const host = await mount(<GameSpendLine concept="flame" held={0} cost={1} format={meeshCount} missing={forAFreeze} />);
    await click(host.querySelector<HTMLElement>('[data-game-missing="spend_missing"]'));
    expect(detailStore.get()?.detail.name).toBe('Il manque 1 Meesh pour prendre une Veilleuse.');
    expect(detailStore.get()?.detail.what).toBe('C’est ce qu’il te manque pour faire ce geste.');
  });

  test('chaque valeur se touche et ouvre SES précisions', async () => {
    const host = await mount(<GameSpendLine concept="flame" held={5} cost={3} format={meeshCount} missing={forAFreeze} />);
    const chips = Array.from(host.querySelectorAll<HTMLElement>('[data-game-spend] [data-detail]'));
    expect(chips).toHaveLength(2);
    await click(chips[1] ?? null);
    expect(detailStore.get()?.detail.name).toBe('Il faut');
  });
});

describe('la ligne d’exigence', () => {
  test('dit où l’on en est, le seuil et ce qui manque', () => {
    const page = text(renderToStaticMarkup(<GameRequirementLine concept="missions" current={3} required={5} />));
    expect(page).toContain('Niveau 3');
    expect(page).toContain('Requis 5');
    expect(page).not.toContain('Il manque');
  });

  test('se tait sur le manque quand l’exigence est remplie', () => {
    const page = text(renderToStaticMarkup(<GameRequirementLine concept="missions" current={7} required={5} />));
    expect(page).not.toContain('Il manque');
  });

  test('le niveau compté peut être le RECORD (la ligue, le duo)', () => {
    const page = text(renderToStaticMarkup(<GameRequirementLine concept="league" current={8} required={10} record />));
    expect(page).toContain('Au plus haut 8');
  });
});

describe('le solde d’une dépense roule', () => {
  test('un solde qui change défile à l’écran, et le lecteur d’écran lit la valeur exacte tout de suite', async () => {
    const holder: { set: (held: number) => void } = { set: () => undefined };
    function Bench() {
      const [held, setHeld] = useState(10);
      holder.set = setHeld;
      return <GameSpendLine concept="flame" held={held} cost={3} format={meeshCount} missing={forAFreeze} />;
    }
    const host = await mount(<Bench />);
    const chip = () => host.querySelector('[data-chip="spend_held"]');
    await act(async () => holder.set(50));
    expect(chip()?.querySelector('[aria-hidden="true"]')?.textContent).toBe('10 Meeshes');
    expect(chip()?.querySelector('.sr-only')?.textContent).toBe('50 Meeshes');
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, ROLL_MS + 100)));
    expect(chip()?.querySelector('[aria-hidden="true"]')).toBeNull();
    expect(chip()?.querySelector('.sr-only')).toBeNull();
    expect(chip()?.textContent).toContain('50 Meeshes');
  });
});

describe('une pastille de fait tient son texte au milieu de sa hauteur (#25400)', () => {
  test('la cible de 44 px centre le libellé et la valeur, au lieu de les coller en haut', () => {
    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(<GameSpendLine concept="flame" held={5} cost={3} format={meeshCount} missing={forAFreeze} />);
    const chips = [...host.querySelectorAll('[data-chip] > *')].map((chip) => chip.className.split(/\s+/));
    expect(chips.length).toBe(2);
    for (const classes of chips) expect({ tall: classes.includes('min-h-[44px]'), centered: classes.includes('items-center'), top: classes.includes('items-baseline') }).toEqual({ tall: true, centered: true, top: false });
  });
});
