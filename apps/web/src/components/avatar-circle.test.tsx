import { beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { avatarCircleOf } from '@/lib/relations/avatar-circle';

import { Avatar } from './avatar';

/**
 * LA PASTILLE DE CERCLE SUR L'AVATAR (spec 2026-12-06 § 3, iso iOS #20178) — EN BAS À GAUCHE, par-dessus l'avatar ;
 * la présence garde le bas à droite ; le lecteur d'écran entend le cercle avec le nom ; hors cercle, rien.
 */

beforeAll(async () => {
  await loadInterfaceCatalog('fr');
});

const ADA = 'b'.repeat(24);
const render = (props: Readonly<Record<string, unknown>>) => renderToStaticMarkup(<Avatar initials="AD" color="#6366f1" size={48} name="Ada" {...props} />);

describe('le cercle d’une personne', () => {
  test('un Proche : 🔥, nommé « Proche » ; Public ou aucun lien : rien ; sans personne : rien', () => {
    expect(avatarCircleOf([{ userId: ADA, effectiveLevel: 'CLOSE' }], ADA, 'fr')).toEqual({ level: 'CLOSE', icon: '🔥', spoken: 'Proche' });
    expect(avatarCircleOf([{ userId: ADA, effectiveLevel: 'PUBLIC' }], ADA, 'fr')).toBeUndefined();
    expect(avatarCircleOf([], ADA, 'fr')).toBeUndefined();
    expect(avatarCircleOf(undefined, ADA, 'fr')).toBeUndefined();
    expect(avatarCircleOf([{ userId: ADA, effectiveLevel: 'BLOOD' }], undefined, 'fr')).toBeUndefined();
  });
});

describe('la pastille sur l’avatar', () => {
  const circle = { level: 'BLOOD', icon: '🩸', spoken: 'Sang' } as const;

  test('se pose EN BAS À GAUCHE, et se dit avec le nom', () => {
    const html = render({ circle, presence: 'online' });
    expect(html).toContain('data-avatar-circle="BLOOD"');
    const style = /data-avatar-circle="BLOOD"[^>]*style="([^"]*)"/.exec(html)?.[1] ?? '';
    const left = Number(/left:(-?[\d.]+)px/.exec(style)?.[1]);
    const top = Number(/top:(-?[\d.]+)px/.exec(style)?.[1]);
    expect(left).toBeLessThan(48 / 2);
    expect(top).toBeGreaterThan(48 / 2);
    expect(html).toContain('aria-label="Ada, Sang"');
    expect(html).toContain('data-presence="online"');
  });

  test('sous la taille minimale, elle ne se pose pas mais le cercle se dit encore', () => {
    const html = render({ circle, size: 24 });
    expect(html).not.toContain('data-avatar-circle');
    expect(html).toContain('aria-label="Ada, Sang"');
  });

  test('hors cercle : ni pastille, ni phrase', () => {
    const html = render({});
    expect(html).not.toContain('data-avatar-circle');
    expect(html).toContain('aria-label="Ada"');
  });
});
