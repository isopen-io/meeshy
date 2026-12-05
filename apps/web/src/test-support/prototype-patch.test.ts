import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from './happy-dom-environment';

import { patchPrototype, patchPrototypes, stubPrototype } from './prototype-patch';

class Ancetre {
  marche(): string {
    return 'ancetre';
  }

  get taille(): number {
    return 1;
  }
}

class Descendant extends Ancetre {
  propre(): string {
    return 'propre';
  }
}

const descripteurPropre = (cible: object, cle: PropertyKey) => Object.getOwnPropertyDescriptor(cible, cle);

describe('patchPrototype — le pas-de-deux du descripteur', () => {
  test('rend un descripteur PROPRE à l’identique', () => {
    const avant = descripteurPropre(Descendant.prototype, 'propre');
    const rendre = stubPrototype(Descendant.prototype, 'propre', () => 'espion');

    expect(new Descendant().propre()).toBe('espion');
    rendre();

    expect(descripteurPropre(Descendant.prototype, 'propre')).toEqual(avant!);
    expect(new Descendant().propre()).toBe('propre');
  });

  test('ne laisse AUCUNE propriété propre quand la valeur venait de l’héritage — c’est l’ombre', () => {
    expect(descripteurPropre(Descendant.prototype, 'marche')).toBeUndefined();

    const rendre = stubPrototype(Descendant.prototype, 'marche', () => 'espion');
    expect(new Descendant().marche()).toBe('espion');
    rendre();

    expect(descripteurPropre(Descendant.prototype, 'marche')).toBeUndefined();
    expect(new Descendant().marche()).toBe('ancetre');
  });

  test('une ombre rendue par affectation MASQUE l’ancêtre — le défaut que le helper ferme', () => {
    const original = Descendant.prototype.marche;
    Descendant.prototype.marche = function espion() {
      return 'espion';
    };
    Descendant.prototype.marche = original;

    expect(descripteurPropre(Descendant.prototype, 'marche')).not.toBeUndefined();
    Reflect.deleteProperty(Descendant.prototype, 'marche');
    expect(descripteurPropre(Descendant.prototype, 'marche')).toBeUndefined();
  });

  test('pose un MUTATEUR par défaut quand le descripteur n’en porte pas, pour qu’une affectation ne lève pas', () => {
    const rendre = patchPrototype(Descendant.prototype, 'taille', { get: () => 42 });

    const instance = new Descendant();
    expect(instance.taille).toBe(42);
    expect(() => {
      (instance as { taille: number }).taille = 7;
    }).not.toThrow();
    expect(instance.taille).toBe(7);
    expect(new Descendant().taille).toBe(42);

    rendre();
    expect(descripteurPropre(Descendant.prototype, 'taille')).toBeUndefined();
    expect(new Descendant().taille).toBe(1);
  });

  test('garde le mutateur fourni par l’appelant', () => {
    const vus: number[] = [];
    const rendre = patchPrototype(Descendant.prototype, 'taille', { get: () => 3, set: (valeur: number) => void vus.push(valeur) });

    const instance = new Descendant();
    (instance as { taille: number }).taille = 9;
    expect(vus).toEqual([9]);
    expect(instance.taille).toBe(3);

    rendre();
  });

  test('rend la propriété configurable même si l’appelant l’oublie, sinon rien ne se rend', () => {
    const rendre = patchPrototype(Descendant.prototype, 'propre', { value: () => 'espion', configurable: false });
    expect(descripteurPropre(Descendant.prototype, 'propre')?.configurable).toBe(true);
    rendre();
    expect(new Descendant().propre()).toBe('propre');
  });

  test('un second appel de `rendre` ne défait pas une pose plus récente', () => {
    const rendre = stubPrototype(Descendant.prototype, 'propre', () => 'premier');
    rendre();
    const rendreAutre = stubPrototype(Descendant.prototype, 'propre', () => 'second');
    rendre();

    expect(new Descendant().propre()).toBe('second');
    rendreAutre();
    expect(new Descendant().propre()).toBe('propre');
  });

  test('`patchPrototypes` rend tout, dans l’ordre inverse de la pose', () => {
    const rendre = patchPrototypes([
      [Descendant.prototype, 'propre', { value: () => 'a' }],
      [Descendant.prototype, 'marche', { value: () => 'b' }],
    ]);

    expect(new Descendant().propre()).toBe('a');
    expect(new Descendant().marche()).toBe('b');

    rendre();

    expect(new Descendant().propre()).toBe('propre');
    expect(descripteurPropre(Descendant.prototype, 'marche')).toBeUndefined();
  });

  test('hérite de l’énumérabilité de ce qu’il remplace, propre ou hérité', () => {
    const rendrePropre = stubPrototype(Descendant.prototype, 'propre', () => 'x');
    expect(descripteurPropre(Descendant.prototype, 'propre')?.enumerable).toBe(
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Descendant.prototype), 'marche')?.enumerable ?? false,
    );
    rendrePropre();

    const rendreHerite = stubPrototype(Descendant.prototype, 'marche', () => 'x');
    expect(descripteurPropre(Descendant.prototype, 'marche')?.enumerable).toBe(false);
    rendreHerite();
  });
});

/**
 * Le témoin de la CAUSE RÉELLE : les classes du DOM, pas des classes
 * synthétiques. `animate` vit sur `Element.prototype` ; l'espionner depuis
 * `HTMLElement.prototype` et le « rendre » par affectation masque
 * définitivement `Element.prototype.animate` pour tout le processus — c'est le
 * mécanisme exact des 200 rouges du 2026-12-04 (#21658).
 */
describe('sur les classes du DOM — le mécanisme des 200 rouges', () => {
  beforeAll(() => ensureHappyDomRegistered());
  afterAll(async () => {
    await releaseHappyDomIfRegistered();
  });

  test('l’affectation de restauration MASQUE `Element.prototype.animate` ; le helper, non', () => {
    const avant = Object.getOwnPropertyDescriptor(Element.prototype, 'animate');

    // La forme fautive, écrite telle qu'elle vivait dans le dépôt.
    const proto = HTMLElement.prototype;
    const original = proto.animate;
    proto.animate = function espion() {
      return {} as Animation;
    };
    proto.animate = original;

    const espionsVus: string[] = [];
    const rendreElement = stubPrototype(Element.prototype, 'animate', function victime(this: Element) {
      espionsVus.push(this.tagName);
      return {} as Animation;
    });
    document.createElement('div').animate([], 0);
    rendreElement();

    // L'ombre a avalé l'espion du fichier suivant : c'est le symptôme mesuré.
    expect(espionsVus).toEqual([]);

    Reflect.deleteProperty(HTMLElement.prototype, 'animate');

    // Le helper, lui, ne laisse rien derrière : le même espion est appelé.
    const rendreOmbre = stubPrototype(HTMLElement.prototype, 'animate', function espion() {
      return {} as Animation;
    });
    rendreOmbre();
    expect(Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate')).toBeUndefined();

    const vus: string[] = [];
    const rendreApres = stubPrototype(Element.prototype, 'animate', function victime(this: Element) {
      vus.push(this.tagName);
      return {} as Animation;
    });
    document.createElement('div').animate([], 0);
    rendreApres();
    expect(vus).toEqual(['DIV']);

    expect(Object.getOwnPropertyDescriptor(Element.prototype, 'animate')).toEqual(avant!);
  });

  test('un accesseur posé sans mutateur ne fait pas LEVER une affectation, et se rend à l’identique', () => {
    // happy-dom sert `offsetHeight` en LECTURE SEULE (`set: undefined`) : une
    // affectation y lève en mode strict, et c'est la dette que le helper paie.
    const avant = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
    expect(avant?.set).toBeUndefined();

    const rendre = patchPrototype(HTMLElement.prototype, 'offsetHeight', { get: () => 120 });
    const element = document.createElement('div');

    expect(element.offsetHeight).toBe(120);
    expect(() => {
      (element as { offsetHeight: number }).offsetHeight = 7;
    }).not.toThrow();
    expect(element.offsetHeight).toBe(7);

    rendre();
    expect(Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')).toEqual(avant!);
  });
});
