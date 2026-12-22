import { beforeEach, describe, expect, test } from 'bun:test';

import { callCoversScreen } from './call-presentation';
import { bannerShown, forgetIncomingForm, incomingFormOf, stowedRinging, type ActiveCall, type CallDisplay } from './call-store';

/**
 * **LA FORME D'UN APPEL ENTRANT SE DÉCIDE À SON ARRIVÉE** (#23184 ; iOS `incomingRingingMode(appIsActive:)`) :
 * onglet visible ⇒ la grande bannière ; onglet masqué ⇒ le plein écran, que la sonnerie de la notification a déjà
 * annoncé. Elle ne change pas en cours de sonnerie : l'onglet qu'on quitte puis retrouve ne fait pas sauter la carte.
 */

type Ring = Pick<ActiveCall, 'callId' | 'conversationId' | 'phase' | 'display'>;
const ring = (display: CallDisplay = 'full', callId: string | null = 'c1'): Ring => ({ callId, conversationId: 'conv', phase: { kind: 'incoming' }, display });
const live = (display: CallDisplay): Ring => ({ callId: 'c1', conversationId: 'conv', phase: { kind: 'connected' }, display });

beforeEach(forgetIncomingForm);

describe('la forme décidée à l’arrivée', () => {
  test('onglet visible ⇒ bannière', () => {
    expect(incomingFormOf(ring(), true)).toBe('banner');
  });

  test('onglet masqué ⇒ plein écran', () => {
    expect(incomingFormOf(ring(), false)).toBe('full');
  });

  test('elle tient pour la durée de la sonnerie, dans les deux sens', () => {
    expect(incomingFormOf(ring(), false)).toBe('full');
    expect(incomingFormOf(ring(), true)).toBe('full');
    forgetIncomingForm();
    expect(incomingFormOf(ring(), true)).toBe('banner');
    expect(incomingFormOf(ring(), false)).toBe('banner');
  });

  test('un autre appel se décide à son tour', () => {
    expect(incomingFormOf(ring('full', 'a'), false)).toBe('full');
    expect(incomingFormOf(ring('full', 'b'), true)).toBe('banner');
  });

  test('hors sonnerie, la forme est celle d’avant : le plein écran', () => {
    expect(incomingFormOf(live('full'), true)).toBe('full');
    expect(incomingFormOf(null, true)).toBe('full');
  });
});

describe('ce que la bannière couvre — rien', () => {
  test('une sonnerie en bannière ne couvre pas l’écran, rangée ou non ; en plein écran, elle le couvre', () => {
    expect(callCoversScreen(ring('full'), 'banner')).toBe(false);
    expect(callCoversScreen(ring('pill'), 'banner')).toBe(false);
    expect(callCoversScreen(ring('full'), 'full')).toBe(true);
  });

  test('la fin d’un appel couvre toujours, et l’appel vivant plein écran aussi', () => {
    expect(callCoversScreen({ phase: { kind: 'ended', reason: 'local', detail: null }, display: 'pill' }, 'banner')).toBe(true);
    expect(callCoversScreen(live('full'), 'banner')).toBe(true);
  });
});

describe('la bannière se montre, ou l’appel est rangé', () => {
  test('bannière : sonnerie, plein écran logique, forme bannière', () => {
    expect(bannerShown(ring('full'), 'banner')).toBe(true);
    expect(bannerShown(ring('full'), 'full')).toBe(false);
    expect(bannerShown(ring('pill'), 'banner')).toBe(false);
    expect(bannerShown(live('full'), 'banner')).toBe(false);
    expect(bannerShown(null, 'banner')).toBe(false);
  });

  test('rangée, la sonnerie reste dans le bandeau d’appel réduit — repliée en bulle aussi : aucune vignette ne sonne', () => {
    expect(stowedRinging(ring('pill'), 'banner')).toBe(true);
    expect(stowedRinging(ring('bubble'), 'banner')).toBe(true);
    expect(stowedRinging(ring('full'), 'banner')).toBe(false);
    expect(stowedRinging(ring('pill'), 'full')).toBe(false);
  });
});
