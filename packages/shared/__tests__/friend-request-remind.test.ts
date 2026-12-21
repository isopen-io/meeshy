/**
 * LA RELANCE D'UNE DEMANDE D'AMI (#22743) — la loi pure et ses vecteurs partagés
 * (`packages/shared/design/friends/friend-request-remind-vectors.json`), PRODUITS par la loi TS et
 * rejoués par iOS, Android et le web. Sur divergence, le TS a raison.
 *
 * Régénération voulue : `UPDATE_FRIENDS_VECTORS=1 npx vitest run __tests__/friend-request-remind.test.ts`.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FRIEND_REQUEST_MAX_REMINDS,
  FRIEND_REQUEST_REMIND_EXHAUSTED,
  FRIEND_REQUEST_REMIND_INTERVAL_HOURS,
  FRIEND_REQUEST_REMIND_TOO_SOON,
  friendRequestNextRemindAt,
  friendRequestRemindCount,
  friendRequestRemindWindow,
  friendRequestSurfacedAt,
} from '../utils/friend-request-remind';

const FILE = join(__dirname, '../design/friends/friend-request-remind-vectors.json');

const at = (iso: string): Date => new Date(iso);
const SENT = '2026-12-01T09:00:00.000Z';

describe('quand une demande peut être relancée', () => {
  it('attend 24 h après l’envoi de la demande : l’envoi a déjà prévenu le destinataire', () => {
    const early = friendRequestRemindWindow({ sentAt: at(SENT), remindedAt: null, remindCount: 0, now: at('2026-12-02T08:59:59.999Z') });
    expect(early).toEqual({ canRemind: false, remindsLeft: 3, nextRemindAt: at('2026-12-02T09:00:00.000Z'), refusal: 'too-soon' });

    const onTime = friendRequestRemindWindow({ sentAt: at(SENT), remindedAt: null, remindCount: 0, now: at('2026-12-02T09:00:00.000Z') });
    expect(onTime).toEqual({ canRemind: true, remindsLeft: 3, nextRemindAt: at('2026-12-02T09:00:00.000Z'), refusal: null });
  });

  it('attend 24 h après la DERNIÈRE relance, pas après la création', () => {
    const facts = { sentAt: at(SENT), remindedAt: at('2026-12-05T18:30:00.000Z'), remindCount: 1 };
    expect(friendRequestRemindWindow({ ...facts, now: at('2026-12-06T18:29:00.000Z') })).toMatchObject({ canRemind: false, remindsLeft: 2, refusal: 'too-soon' });
    expect(friendRequestRemindWindow({ ...facts, now: at('2026-12-06T18:30:00.000Z') })).toMatchObject({ canRemind: true, remindsLeft: 2, refusal: null });
  });

  it('s’arrête à trois relances : au plafond il n’y a plus de prochaine fois, même des mois plus tard', () => {
    const exhausted = friendRequestRemindWindow({ sentAt: at(SENT), remindedAt: at('2026-12-04T09:00:00.000Z'), remindCount: 3, now: at('2027-06-01T00:00:00.000Z') });
    expect(exhausted).toEqual({ canRemind: false, remindsLeft: 0, nextRemindAt: null, refusal: 'exhausted' });
    expect(friendRequestRemindWindow({ sentAt: at(SENT), remindedAt: null, remindCount: 12, now: at('2027-06-01T00:00:00.000Z') }).remindsLeft).toBe(0);
  });

  it('lit zéro relance sur une ligne d’avant la relance : compte absent, nul ou illisible', () => {
    for (const remindCount of [undefined, null, -2, Number.NaN, Number.POSITIVE_INFINITY, 0.9]) {
      expect(friendRequestRemindCount(remindCount)).toBe(0);
    }
    expect(friendRequestRemindCount(2.7)).toBe(2);
    expect(friendRequestRemindWindow({ sentAt: at(SENT), now: at('2026-12-03T09:00:00.000Z') })).toMatchObject({ canRemind: true, remindsLeft: 3 });
  });

  it('dit la prochaine relance sans horloge, pour que la ligne l’affiche', () => {
    expect(friendRequestNextRemindAt({ sentAt: at(SENT) })).toEqual(at('2026-12-02T09:00:00.000Z'));
    expect(friendRequestNextRemindAt({ sentAt: at(SENT), remindedAt: at('2026-12-03T10:00:00.000Z'), remindCount: 2 })).toEqual(at('2026-12-04T10:00:00.000Z'));
    expect(friendRequestNextRemindAt({ sentAt: at(SENT), remindedAt: at('2026-12-03T10:00:00.000Z'), remindCount: 3 })).toBeNull();
  });
});

describe('où une demande relancée se range dans « À répondre »', () => {
  it('remonte à la date de sa dernière relance', () => {
    expect(friendRequestSurfacedAt({ sentAt: at(SENT), remindedAt: at('2026-12-05T18:30:00.000Z') })).toEqual(at('2026-12-05T18:30:00.000Z'));
  });

  it('garde sa date de création tant qu’elle n’a pas été relancée', () => {
    expect(friendRequestSurfacedAt({ sentAt: at(SENT), remindedAt: null })).toEqual(at(SENT));
    expect(friendRequestSurfacedAt({ sentAt: at(SENT) })).toEqual(at(SENT));
  });

  it('ignore une relance illisible ou datée d’avant la création', () => {
    expect(friendRequestSurfacedAt({ sentAt: at(SENT), remindedAt: new Date(Number.NaN) })).toEqual(at(SENT));
    expect(friendRequestSurfacedAt({ sentAt: at(SENT), remindedAt: at('2026-11-30T00:00:00.000Z') })).toEqual(at(SENT));
  });
});

describe('les codes de refus du contrat', () => {
  it('sont ceux que la passerelle sert', () => {
    expect(FRIEND_REQUEST_REMIND_TOO_SOON).toBe('FRIEND_REQUEST_REMIND_TOO_SOON');
    expect(FRIEND_REQUEST_REMIND_EXHAUSTED).toBe('FRIEND_REQUEST_REMIND_EXHAUSTED');
  });
});

type CaseInput = { readonly sentAt: string; readonly remindedAt: string | null; readonly remindCount: number | null; readonly now: string };

const PLAN: readonly { readonly name: string; readonly input: CaseInput }[] = [
  { name: 'jamais relancée, une heure après l’envoi : trop tôt', input: { sentAt: SENT, remindedAt: null, remindCount: 0, now: '2026-12-01T10:00:00.000Z' } },
  { name: 'jamais relancée, une milliseconde avant les 24 h : trop tôt', input: { sentAt: SENT, remindedAt: null, remindCount: 0, now: '2026-12-02T08:59:59.999Z' } },
  { name: 'jamais relancée, 24 h pile après l’envoi : possible', input: { sentAt: SENT, remindedAt: null, remindCount: 0, now: '2026-12-02T09:00:00.000Z' } },
  { name: 'ligne d’avant la relance (compte absent), trois jours après : possible', input: { sentAt: SENT, remindedAt: null, remindCount: null, now: '2026-12-04T09:00:00.000Z' } },
  { name: 'relancée une fois il y a deux heures : trop tôt, deux relances restent', input: { sentAt: SENT, remindedAt: '2026-12-03T12:00:00.000Z', remindCount: 1, now: '2026-12-03T14:00:00.000Z' } },
  { name: 'relancée une fois il y a 24 h : possible', input: { sentAt: SENT, remindedAt: '2026-12-03T12:00:00.000Z', remindCount: 1, now: '2026-12-04T12:00:00.000Z' } },
  { name: 'relancée deux fois, 25 h après la dernière : possible, une relance reste', input: { sentAt: SENT, remindedAt: '2026-12-05T08:00:00.000Z', remindCount: 2, now: '2026-12-06T09:00:00.000Z' } },
  { name: 'relancée trois fois : plafond, plus de prochaine fois', input: { sentAt: SENT, remindedAt: '2026-12-06T09:00:00.000Z', remindCount: 3, now: '2026-12-20T09:00:00.000Z' } },
  { name: 'compte au-delà du plafond : plafond', input: { sentAt: SENT, remindedAt: '2026-12-06T09:00:00.000Z', remindCount: 7, now: '2026-12-20T09:00:00.000Z' } },
  { name: 'compte négatif : se lit zéro', input: { sentAt: SENT, remindedAt: null, remindCount: -1, now: '2026-12-02T09:00:00.000Z' } },
  { name: 'relance datée d’avant la création : ignorée, la création fait foi', input: { sentAt: SENT, remindedAt: '2026-11-28T09:00:00.000Z', remindCount: 1, now: '2026-12-02T08:00:00.000Z' } },
];

const iso = (date: Date | null): string | null => (date === null ? null : date.toISOString());

const evaluate = (input: CaseInput) => {
  const facts = { sentAt: at(input.sentAt), remindedAt: input.remindedAt === null ? null : at(input.remindedAt), remindCount: input.remindCount };
  const window = friendRequestRemindWindow({ ...facts, now: at(input.now) });
  return {
    canRemind: window.canRemind,
    remindsLeft: window.remindsLeft,
    nextRemindAt: iso(window.nextRemindAt),
    refusal: window.refusal,
    surfacedAt: iso(friendRequestSurfacedAt(facts)),
  };
};

const render = (): string =>
  `${JSON.stringify(
    {
      $format: 'friend-request-remind/1',
      $comment:
        'La relance d’une demande d’ami (#22743) — produit par packages/shared/utils/friend-request-remind.ts, rejoué tel quel par iOS, Android et le web, jamais copié. ' +
        'input : sentAt (création de la demande), remindedAt (dernière relance ou null), remindCount (relances faites ; null = ligne d’avant la relance, se lit zéro), now. ' +
        'expected : canRemind, remindsLeft, nextRemindAt (null au plafond ; déjà passée quand la relance est possible), refusal (too-soon | exhausted | null), ' +
        'surfacedAt (la date à laquelle la demande se range dans « À répondre », la plus récente d’abord). Dates ISO 8601 UTC à la milliseconde.',
      intervalHours: FRIEND_REQUEST_REMIND_INTERVAL_HOURS,
      maxReminds: FRIEND_REQUEST_MAX_REMINDS,
      cases: PLAN.map(({ name, input }) => ({ name, input, expected: evaluate(input) })),
    },
    null,
    2,
  )}\n`;

if (process.env.UPDATE_FRIENDS_VECTORS === '1') writeFileSync(FILE, render());

describe('friend-request-remind-vectors.json ne diverge pas de la loi', () => {
  it('est exactement ce que la loi produit', () => {
    expect(JSON.parse(readFileSync(FILE, 'utf8'))).toEqual(JSON.parse(render()));
  });

  it('porte les trois verdicts : possible, trop tôt, plafond', () => {
    const verdicts = new Set(PLAN.map(({ input }) => evaluate(input).refusal));
    expect(verdicts).toEqual(new Set([null, 'too-soon', 'exhausted']));
  });
});
