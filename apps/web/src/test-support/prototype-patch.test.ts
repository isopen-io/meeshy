import { describe, expect, it } from 'bun:test';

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
  it('rend un descripteur PROPRE à l’identique', () => {
    const avant = descripteurPropre(Descendant.prototype, 'propre');
    const rendre = stubPrototype(Descendant.prototype, 'propre', () => 'espion');

    expect(new Descendant().propre()).toBe('espion');
    rendre();

    expect(descripteurPropre(Descendant.prototype, 'propre')).toEqual(avant!);
    expect(new Descendant().propre()).toBe('propre');
  });

  it('ne laisse AUCUNE propriété propre quand la valeur venait de l’héritage — c’est l’ombre', () => {
    expect(descripteurPropre(Descendant.prototype, 'marche')).toBeUndefined();

    const rendre = stubPrototype(Descendant.prototype, 'marche', () => 'espion');
    expect(new Descendant().marche()).toBe('espion');
    rendre();

    expect(descripteurPropre(Descendant.prototype, 'marche')).toBeUndefined();
    expect(new Descendant().marche()).toBe('ancetre');
  });

  it('une ombre rendue par affectation MASQUE l’ancêtre — le défaut que le helper ferme', () => {
    const original = Descendant.prototype.marche;
    Descendant.prototype.marche = function espion() {
      return 'espion';
    };
    Descendant.prototype.marche = original;

    expect(descripteurPropre(Descendant.prototype, 'marche')).not.toBeUndefined();
    Reflect.deleteProperty(Descendant.prototype, 'marche');
    expect(descripteurPropre(Descendant.prototype, 'marche')).toBeUndefined();
  });

  it('pose un MUTATEUR par défaut quand le descripteur n’en porte pas, pour qu’une affectation ne lève pas', () => {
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

  it('garde le mutateur fourni par l’appelant', () => {
    const vus: number[] = [];
    const rendre = patchPrototype(Descendant.prototype, 'taille', { get: () => 3, set: (valeur: number) => void vus.push(valeur) });

    const instance = new Descendant();
    (instance as { taille: number }).taille = 9;
    expect(vus).toEqual([9]);
    expect(instance.taille).toBe(3);

    rendre();
  });

  it('rend la propriété configurable même si l’appelant l’oublie, sinon rien ne se rend', () => {
    const rendre = patchPrototype(Descendant.prototype, 'propre', { value: () => 'espion', configurable: false });
    expect(descripteurPropre(Descendant.prototype, 'propre')?.configurable).toBe(true);
    rendre();
    expect(new Descendant().propre()).toBe('propre');
  });

  it('un second appel de `rendre` ne défait pas une pose plus récente', () => {
    const rendre = stubPrototype(Descendant.prototype, 'propre', () => 'premier');
    rendre();
    const rendreAutre = stubPrototype(Descendant.prototype, 'propre', () => 'second');
    rendre();

    expect(new Descendant().propre()).toBe('second');
    rendreAutre();
    expect(new Descendant().propre()).toBe('propre');
  });

  it('`patchPrototypes` rend tout, dans l’ordre inverse de la pose', () => {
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

  it('hérite de l’énumérabilité de ce qu’il remplace, propre ou hérité', () => {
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
