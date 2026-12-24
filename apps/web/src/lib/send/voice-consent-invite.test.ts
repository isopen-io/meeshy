import { describe, expect, test } from 'bun:test';

import type { VoiceRightOutcome } from '@/lib/api/voice-rights';

import { createVoiceConsentInvite, type VoiceConsentInviteDeps, type VoiceInviteAnswer } from './voice-consent-invite';

const vocal = { file: { type: 'audio/webm' } };
const photo = { file: { type: 'image/jpeg' } };

function rig(over: Partial<VoiceConsentInviteDeps> & { readonly answer?: VoiceInviteAnswer; readonly outcome?: VoiceRightOutcome } = {}) {
  const seen = { asked: 0, granted: 0, notSaved: 0, read: 0 };
  const { answer = 'grant', outcome = { status: 'saved' }, ...deps } = over;
  const invite = createVoiceConsentInvite({
    account: () => 'u1',
    missing: async () => {
      seen.read += 1;
      return true;
    },
    ask: async () => {
      seen.asked += 1;
      return answer;
    },
    grant: async () => {
      seen.granted += 1;
      return outcome;
    },
    onNotSaved: () => {
      seen.notSaved += 1;
    },
    waitAtMostMs: 5,
    ...deps,
  });
  return { invite, seen };
}

describe('l’invite au premier vocal', () => {
  test('l’accord manque : elle se propose avant l’envoi, et « Activer » l’enregistre', async () => {
    const { invite, seen } = rig();
    await invite.before({ attachments: [photo, vocal], endToEnd: false });
    expect(seen).toEqual({ asked: 1, granted: 1, notSaved: 0, read: 1 });
  });

  test('« Plus tard » n’accorde rien, et l’envoi se libère', async () => {
    const { invite, seen } = rig({ answer: 'later' });
    await invite.before({ attachments: [vocal], endToEnd: false });
    expect(seen).toEqual({ asked: 1, granted: 0, notSaved: 0, read: 1 });
  });

  test('une fois par session : le vocal suivant part tout de suite', async () => {
    const { invite, seen } = rig({ answer: 'later' });
    await invite.before({ attachments: [vocal], endToEnd: false });
    expect(invite.before({ attachments: [vocal], endToEnd: false })).toBeNull();
    expect(seen.asked).toBe(1);
  });

  test('un accord déjà connu ne retient rien et ne lit rien', () => {
    const { invite, seen } = rig({ knownGranted: () => true });
    expect(invite.before({ attachments: [vocal], endToEnd: false })).toBeNull();
    expect(seen).toEqual({ asked: 0, granted: 0, notSaved: 0, read: 0 });
  });

  test('un autre compte de la même session est invité à son tour', async () => {
    let account = 'u1';
    const { invite, seen } = rig({ account: () => account, answer: 'later' });
    await invite.before({ attachments: [vocal], endToEnd: false });
    account = 'u2';
    await invite.before({ attachments: [vocal], endToEnd: false });
    expect(seen.asked).toBe(2);
  });

  test('en bout en bout : ni invite, ni lecture, ni attente', () => {
    const { invite, seen } = rig();
    expect(invite.before({ attachments: [vocal], endToEnd: true })).toBeNull();
    expect(seen).toEqual({ asked: 0, granted: 0, notSaved: 0, read: 0 });
  });

  test('sans vocal, ou sans compte : l’envoi n’attend rien', () => {
    expect(rig().invite.before({ attachments: [photo], endToEnd: false })).toBeNull();
    expect(rig({ account: () => null }).invite.before({ attachments: [vocal], endToEnd: false })).toBeNull();
  });

  test('accord déjà donné : aucune invite', async () => {
    const { invite, seen } = rig({ missing: async () => false });
    await invite.before({ attachments: [vocal], endToEnd: false });
    expect(seen.asked).toBe(0);
  });

  test('lecture en échec ou muette : aucune invite, le vocal part, et le suivant pourra la proposer', async () => {
    const failing = rig({ missing: () => Promise.reject(new Error('réseau')) });
    await failing.invite.before({ attachments: [vocal], endToEnd: false });
    const silent = rig({ missing: () => new Promise<boolean>(() => undefined) });
    await silent.invite.before({ attachments: [vocal], endToEnd: false });
    expect([failing.seen.asked, silent.seen.asked]).toEqual([0, 0]);
    expect(failing.invite.before({ attachments: [vocal], endToEnd: false })).not.toBeNull();
  });

  test('accord refusé, en panne ou sans réponse : c’est dit, et le vocal part', async () => {
    const refused = rig({ outcome: { status: 'refused' } });
    const broken = rig({ grant: () => Promise.reject(new Error('réseau')) });
    const silent = rig({ grant: () => new Promise<VoiceRightOutcome>(() => undefined) });
    for (const { invite } of [refused, broken, silent]) await invite.before({ attachments: [vocal], endToEnd: false });
    expect([refused.seen.notSaved, broken.seen.notSaved, silent.seen.notSaved]).toEqual([1, 1, 1]);
  });

  test('l’invite ne peut pas s’afficher : le vocal part quand même', async () => {
    const { invite, seen } = rig({ ask: () => Promise.reject(new Error('chunk')) });
    await invite.before({ attachments: [vocal], endToEnd: false });
    expect(seen.granted).toBe(0);
  });
});
