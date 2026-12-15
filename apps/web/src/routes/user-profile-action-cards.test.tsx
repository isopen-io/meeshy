import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ProfileSendContentRow } from './user-profile-send-content';
import { BRAND_FILL, BRAND_SOFT } from './user-profile-style';
import { ProfileTalkieRowView } from './user-profile-talkie';

/**
 * **LES CARTES DE LA FACE ACTIONS SE PEIGNENT EN TEINTE DOUCE** (#21806) — l'indigo plein est réservé aux
 * boutons pleins à texte blanc : sous lui, un texte secondaire et un contour indigo disparaissaient.
 */

beforeAll(async () => {
  ensureHappyDomRegistered();
  await loadCirclesCatalog('fr');
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const noop = () => undefined;

const talkie = (supported: boolean) =>
  renderToStaticMarkup(
    <ProfileTalkieRowView language="fr" name="Ada" supported={supported} phase="idle" waking={false} voiceMessage={false} onPress={noop} onRelease={noop} />,
  );

describe('les cartes Talkie, Ensemble et Envoyer un contenu', () => {
  test('BRAND_SOFT est la teinte de marque à 8 %, distincte du remplissage plein', () => {
    expect(BRAND_SOFT).toBe('color-mix(in srgb, var(--color-ios-brand) 8%, transparent)');
    expect(BRAND_SOFT).not.toBe(BRAND_FILL);
  });

  test('Talkie, offert ou non, n’a plus de fond (#24075, demande porteur du 2026-12-15) : ni teinte douce, ni indigo plein', () => {
    for (const html of [talkie(true), talkie(false)]) {
      const block = /^<(?:div|p) data-talkie-(?:row|unsupported)=""[^>]*>/.exec(html)?.[0] ?? '';
      expect(block).not.toBe('');
      expect(block).not.toContain('background');
      expect(html).not.toContain(BRAND_SOFT);
      expect(html).not.toContain(`background-color:${BRAND_FILL}`);
    }
  });

  test('Envoyer un contenu se pose sur la teinte douce', () => {
    const html = renderToStaticMarkup(<ProfileSendContentRow language="fr" person={{ id: 'p', name: 'Ada' }} viewerId="me" onNotice={noop} />);
    expect(html).toContain('data-send-content-row');
    expect(html).toContain(BRAND_SOFT);
    expect(html).not.toContain(`background-color:${BRAND_FILL}`);
  });
});
