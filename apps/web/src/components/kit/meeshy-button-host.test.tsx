import { describe, expect, test } from 'bun:test';

import { kitMount } from '@/test-support/kit-mount';

import { MeeshyButton, MeeshyButtonLabel, meeshyButtonLinkProps, meeshyButtonRecipe, meeshyButtonStyle } from './meeshy-button';

const { mount } = kitMount();

const only = (container: HTMLElement, selector: string): HTMLElement => {
  const found = container.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`${selector} absent`);
  return found;
};

/**
 * CE QUE LE KIT PORTE POUR LES HÔTES DU STUDIO ET DU COMPOSEUR (#25804) :
 * une bascule dite (`aria-pressed`), l'encre lisible d'un fond teinté, et la
 * tenue d'un bouton posée sur un LIEN. Aucun de ces ajouts ne change un
 * bouton qui ne les demande pas.
 */
describe('MeeshyButton — la bascule', () => {
  test('une bascule dit son état par aria-pressed, et le change', () => {
    const off = mount(<MeeshyButton title="Gérer" toggled={false} onPress={() => undefined} />);
    expect(only(off, 'button').getAttribute('aria-pressed')).toBe('false');
    const on = mount(<MeeshyButton title="Terminé" toggled onPress={() => undefined} />);
    expect(only(on, 'button').getAttribute('aria-pressed')).toBe('true');
  });

  test('un bouton qui n’est pas une bascule ne dit rien de tel', () => {
    const plain = mount(<MeeshyButton title="Coller" onPress={() => undefined} />);
    expect(only(plain, 'button').hasAttribute('aria-pressed')).toBe(false);
  });
});

describe('MeeshyButton — l’encre lisible d’un fond teinté', () => {
  test('accent avec encre de teinte : le fond suit l’accent, l’encre suit celle qu’on lui donne', () => {
    const host = mount(<MeeshyButton title="Terminé" kind="accent" tintInk="var(--accent-ink, var(--color-ios-on-brand))" onPress={() => undefined} />);
    const style = only(host, 'button').style;
    expect(style.getPropertyValue('--kit-button-fill')).toContain('--accent');
    expect(style.getPropertyValue('--kit-button-ink')).toContain('--accent-ink');
  });

  test('sans encre de teinte, le genre accent garde son encre d’indigo profond, au caractère près', () => {
    const recipe = meeshyButtonRecipe({ kind: 'accent' });
    expect(recipe.ink).toBe('onSolid');
        expect(String((meeshyButtonStyle(recipe, undefined, 'fit') as Record<string, unknown>)['--kit-button-ink'])).toBe('var(--ios-indigo-950)');
  });

  test('l’encre de teinte ne s’applique qu’au fond plein de l’accent', () => {
    expect(meeshyButtonRecipe({ kind: 'tinted', scheme: 'light', hasTintInk: true }).ink).toBe('accentDeep');
    expect(meeshyButtonRecipe({ kind: 'tinted', scheme: 'dark', hasTintInk: true }).ink).toBe('accent');
    expect(meeshyButtonRecipe({ kind: 'accent', hasTintInk: true }).ink).toBe('tintInk');
    expect(String((meeshyButtonStyle(meeshyButtonRecipe({ kind: 'tinted', hasTintInk: true }), undefined, 'fit', 'black') as Record<string, unknown>)['--kit-button-ink'])).not.toBe('black');
  });
});

describe('MeeshyButton — la tenue posée sur un lien', () => {
  test('un lien reçoit la classe, les rôles et les mesures du bouton, et porte le même libellé', () => {
    const host = mount(
      <a href="/x" {...meeshyButtonLinkProps({ kind: 'tinted', size: 44, width: 'fill' })}>
        <MeeshyButtonLabel title="Plus de packs" />
      </a>,
    );
    const link = only(host, 'a');
    expect(link.className).toBe('kit-button');
    expect(link.getAttribute('data-kit-button')).toBe('');
    expect(link.getAttribute('data-kind')).toBe('tinted');
    expect(link.getAttribute('data-size')).toBe('44');
    expect(link.getAttribute('data-width')).toBe('fill');
    expect(link.style.getPropertyValue('--kit-button-h')).toBe('2.75rem');
    expect(link.style.getPropertyValue('--kit-button-fill')).toContain('16%');
    expect(only(link, '.kit-button__title').textContent).toBe('Plus de packs');
    expect(only(link, '.kit-button__veil').getAttribute('aria-hidden')).toBe('true');
  });

  test('le lien et le bouton du même genre portent les mêmes mesures', () => {
    const asButton = mount(<MeeshyButton title="Plus de packs" kind="tinted" size={44} width="fill" onPress={() => undefined} />);
    const buttonStyle = only(asButton, 'button').style;
    const asLink = mount(<a href="/x" {...meeshyButtonLinkProps({ kind: 'tinted', size: 44, width: 'fill' })}>x</a>);
    const linkStyle = only(asLink, 'a').style;
    for (const name of ['--kit-button-h', '--kit-button-pad', '--kit-button-font', '--kit-button-fill', '--kit-button-ink', '--kit-button-display']) {
      expect(linkStyle.getPropertyValue(name)).toBe(buttonStyle.getPropertyValue(name));
    }
  });
});
