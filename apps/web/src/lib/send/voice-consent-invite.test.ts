import { describe, expect, test } from 'bun:test';

import type { VoiceRightOutcome } from '@/lib/api/voice-rights';

import { createVoiceConsentInvite, type VoiceConsentInviteDeps } from './voice-consent-invite';

const vocal = { file: { type: 'audio/webm' } };
const photo = { file: { type: 'image/jpeg' } };

function rig(over: Partial<VoiceConsentInviteDeps> & { readonly accepts?: boolean; readonly outcome?: VoiceRightOutcome } = {}) {
  const seen = { asked: 0, granted: 0, notSaved: 0 };
  const { accepts = true, outcome = { status: 'saved' }, ...deps } = over;
  const invite = createVoiceConsentInvite({
    account: () => 'u1',
    knownMissing: () => true,
    ask: async (accept) => {
      seen.asked += 1;
      if (accepts) await accept();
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
  return { invite, before: (piece = vocal, endToEnd = false) => invite.before({ attachments: [photo, piece], endToEnd: () => endToEnd }), seen };
}

describe('l’invite au premier vocal', () => {
  test('l’accord manque : elle se propose avant l’envoi, et « Activer » l’enregistre', async () => {
    const { before, seen } = rig();
    await before();
    expect(seen).toEqual({ asked: 1, granted: 1, notSaved: 0 });
  });

  test('« Plus tard » n’accorde rien, et l’envoi se libère', async () => {
    const { before, seen } = rig({ accepts: false });
    await before();
    expect(seen).toEqual({ asked: 1, granted: 0, notSaved: 0 });
  });

  test('une fois par session : le vocal suivant part tout de suite', async () => {
    const { before, seen } = rig({ accepts: false });
    await before();
    expect(before()).toBeNull();
    expect(seen.asked).toBe(1);
  });

  test('accord donné, ou pas encore lu : le vocal part sans attendre, et le suivant pourra la proposer', async () => {
    let missing = false;
    const { before, seen } = rig({ knownMissing: () => missing });
    expect(before()).toBeNull();
    missing = true;
    await before();
    expect(seen.asked).toBe(1);
  });

  test('un autre compte de la même session est invité à son tour', async () => {
    let account = 'u1';
    const { before, seen } = rig({ account: () => account, accepts: false });
    await before();
    account = 'u2';
    await before();
    expect(seen.asked).toBe(2);
  });

  test('la session passée à un autre compte pendant la question : rien ne s’accorde', async () => {
    let account = 'u1';
    const { before, seen } = rig({
      account: () => account,
      ask: async (accept) => {
        account = 'u2';
        await accept();
      },
    });
    await before();
    expect(seen.granted).toBe(0);
  });

  test('en bout en bout, sans vocal ou sans compte : rien n’est demandé', () => {
    expect(rig().before(vocal, true)).toBeNull();
    expect(rig().before(photo)).toBeNull();
    expect(rig({ account: () => null }).before()).toBeNull();
  });

  test('la conversation passe en bout en bout pendant la question : rien ne s’accorde', async () => {
    let sealed = false;
    const { invite, seen } = rig({
      ask: async (accept) => {
        sealed = true;
        await accept();
      },
    });
    await invite.before({ attachments: [vocal], endToEnd: () => sealed });
    expect(seen.granted).toBe(0);
  });

  test('accord lent : le vocal part sans annoncer un échec, qui ne se dit que s’il arrive', async () => {
    let settle: (outcome: VoiceRightOutcome) => void = () => undefined;
    const { before, seen } = rig({ grant: () => new Promise((resolve) => void (settle = resolve)) });
    await before();
    expect(seen.notSaved).toBe(0);
    settle({ status: 'refused' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(seen.notSaved).toBe(1);
  });

  test('accord refusé ou en panne : c’est dit, et le vocal part', async () => {
    const refused = rig({ outcome: { status: 'refused' } });
    const broken = rig({ grant: () => Promise.reject(new Error('réseau')) });
    for (const { before } of [refused, broken]) await before();
    expect([refused.seen.notSaved, broken.seen.notSaved]).toEqual([1, 1]);
  });

  test('l’invite ne peut pas s’afficher : le vocal part quand même', async () => {
    const { before, seen } = rig({ ask: () => Promise.reject(new Error('chunk')) });
    await before();
    expect(seen.granted).toBe(0);
  });
});
