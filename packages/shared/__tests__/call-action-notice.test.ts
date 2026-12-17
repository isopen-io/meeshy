import { describe, expect, it } from 'vitest';

import {
  CALL_ACTION_NOTICE_KIND,
  CALL_ACTIONS,
  callActionNoticeFallbackText,
  callActionNoticeMetadata,
  callActionNoticeText,
  parseCallActionNotice,
  type CallAction,
} from '../utils/call-action-notice';

const actor = { participantId: 'p1', displayName: 'Karim' };

const notice = (action: CallAction) => callActionNoticeMetadata({ actor, action, callId: 'c1' });

describe('l’avis d’une action faite pendant un appel (#24124)', () => {
  it('porte le sens dans la métadonnée : acteur, action, appel — rien d’autre', () => {
    expect(notice('screenshot')).toEqual({
      kind: CALL_ACTION_NOTICE_KIND,
      actor: { participantId: 'p1', displayName: 'Karim' },
      action: 'screenshot',
      callId: 'c1',
    });
  });

  it('distingue la capture d’écran de l’enregistrement d’écran, en français', () => {
    expect(callActionNoticeText(notice('screenshot'), 'fr')).toBe('Karim a fait une capture d’écran de l’appel');
    expect(callActionNoticeText(notice('screen-recording'), 'fr')).toBe('Karim a lancé un enregistrement d’écran de l’appel');
  });

  it('dit chaque action de l’appel par sa phrase', () => {
    expect(callActionNoticeText(notice('screen-share'), 'fr')).toBe('Karim a partagé son écran');
    expect(callActionNoticeText(notice('call-recording-started'), 'fr')).toBe('Karim a lancé l’enregistrement de l’appel');
    expect(callActionNoticeText(notice('call-recording-stopped'), 'fr')).toBe('Karim a arrêté l’enregistrement de l’appel');
  });

  it('se compose dans la langue du lecteur, et retombe sur le français hors catalogue', () => {
    expect(callActionNoticeText(notice('screenshot'), 'en')).toBe('Karim took a screenshot of the call');
    expect(callActionNoticeText(notice('screen-recording'), 'en')).toBe('Karim started a screen recording of the call');
    expect(callActionNoticeText(notice('screenshot'), 'xx')).toBe('Karim a fait une capture d’écran de l’appel');
  });

  it('a une phrase non vide et distincte par action dans chacune des sept langues', () => {
    for (const language of ['fr', 'en', 'es', 'pt', 'de', 'it', 'ar']) {
      const texts = CALL_ACTIONS.map((action) => callActionNoticeText(notice(action), language));
      expect(new Set(texts).size).toBe(CALL_ACTIONS.length);
      texts.forEach((text) => expect(text).toContain('Karim'));
    }
  });

  it('garde un repli français dans le contenu stocké, pour les clients d’avant', () => {
    expect(callActionNoticeFallbackText(notice('screen-share'))).toBe('Karim a partagé son écran');
  });

  it('nettoie un nom qui retournerait la phrase', () => {
    const forged = callActionNoticeMetadata({ actor: { participantId: 'p1', displayName: '‮miraK' }, action: 'screenshot', callId: 'c1' });
    expect(forged.actor.displayName).toBe('miraK');
  });

  it('se relit validée, jamais castée', () => {
    expect(parseCallActionNotice(notice('screen-recording'))).toEqual(notice('screen-recording'));
    expect(parseCallActionNotice({ ...notice('screenshot'), action: 'teleport' })).toBeNull();
    expect(parseCallActionNotice({ ...notice('screenshot'), callId: '' })).toBeNull();
    expect(parseCallActionNotice({ ...notice('screenshot'), kind: 'content-capture' })).toBeNull();
    expect(parseCallActionNotice({ kind: CALL_ACTION_NOTICE_KIND, action: 'screenshot', callId: 'c1' })).toBeNull();
    expect(parseCallActionNotice(null)).toBeNull();
  });

  it('dit aussi l’ARRÊT d’un partage et d’un enregistrement d’écran (directive du 2026-12-16)', () => {
    expect(callActionNoticeText(notice('screen-share-stopped'), 'fr')).toBe('Karim a arrêté le partage d’écran');
    expect(callActionNoticeText(notice('screen-recording-stopped'), 'fr')).toBe('Karim a arrêté l’enregistrement d’écran de l’appel');
    expect(callActionNoticeText(notice('screen-share-stopped'), 'en')).toBe('Karim stopped sharing their screen');
    expect(callActionNoticeText(notice('screen-recording-stopped'), 'pt')).toBe('Karim parou a gravação de tela da chamada');
    expect(parseCallActionNotice(notice('screen-share-stopped'))).toEqual(notice('screen-share-stopped'));
  });

  it('connaît sept actions, et le micro ni la caméra n’en sont pas : ils vont au journal de l’appel', () => {
    expect([...CALL_ACTIONS]).toEqual([
      'screenshot',
      'screen-recording',
      'screen-recording-stopped',
      'screen-share',
      'screen-share-stopped',
      'call-recording-started',
      'call-recording-stopped',
    ]);
  });
});
