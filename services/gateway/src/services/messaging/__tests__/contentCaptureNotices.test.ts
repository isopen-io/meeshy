/**
 * #9617 — CE QUI S'ANNONCE, ET À QUI. Une capture d'un contenu qui disparaît
 * s'annonce à toute la conversation ; une tentative sur une vue unique aussi.
 * Chaque garde a son témoin : participant (actif, non banni), conversation
 * close, conversation du message, auteur, loi de sortie, droit de lecture
 * (masquage illisible ⇒ refus, et le VRAI `readerMayReadMessage`), affichage
 * ATTESTÉ et récent (audit A2, A5, A6).
 *
 * **Ce que ça COÛTE est l'autre moitié**, et elle vit dans
 * `contentCaptureNoticesBudget.test.ts` : les plafonds par déclaration et par
 * heure, le budget d'une déclaration rejouée (#23402), les deux sens du jeton
 * horaire face à une écriture refusée ou scellée (#23406), et l'indépendance de
 * ce jeton au verdict des voisins (#23409). Découpage de #23480 ; monde partagé
 * dans `support/contentCaptureWorld.ts`.
 *
 * @jest-environment node
 */

import { describe, it, expect, afterEach } from '@jest/globals';

import { CAPTURE_AFTER_DISPLAY_MAX_MS, CAPTURE_REPORT_GRACE_MS, VIEW_ONCE_CAPTURE_WINDOW_MS, captureRateLimitKey, recordContentCapture, wasOnActorScreen } from '../contentCaptureNotices';
import { CAPTURE_NOTICE_RETENTION_MS } from '../captureNoticeVisibility';
import {
  ACTOR,
  AFTER_READ,
  ActorRow,
  CONV,
  DEFAULT_MESSAGES,
  EPHEMERAL,
  FOREIGN,
  MessageRow,
  NOW,
  ONCE,
  OTHER_CONV,
  OWN,
  PLAIN,
  SECRET,
  SENDER,
  SENT_AT,
  TIMED,
  USER,
  WITNESS,
  actorRow,
  ago,
  entry,
  flame,
  harness,
  message,
  minutes,
  noticesOf,
  releaseLimiters,
} from './support/contentCaptureWorld';

afterEach(releaseLimiters);

describe('recordContentCapture — ce qui s’annonce (#9617)', () => {
  it('annonce la capture d’une flamme à durée, par le chemin des avis système, remis à son audience', async () => {
    const h = harness();
    const outcome = await h.capture([TIMED]);

    expect(outcome).toEqual({ kind: 'recorded', noticedMessageIds: [TIMED] });
    expect(h.created).toHaveLength(1);
    expect(h.created[0]).toMatchObject({
      conversationId: CONV,
      senderId: ACTOR,
      messageType: 'system',
      messageSource: 'system',
      content: 'Alice (@alice) a capturé l’éphémère du 07/10/2026 à 11:58 (UTC)',
    });
    expect(noticesOf(h.created)[0]).toEqual({
      kind: 'content-capture',
      actor: { participantId: ACTOR, displayName: 'Alice', isAnonymous: false, username: 'alice' },
      capturedMessageId: TIMED,
      nature: 'timed-flame',
      outcome: 'announced',
      captureKind: 'screenshot',
      sentAt: SENT_AT.toISOString(),
    });
    expect(h.deliveries).toHaveLength(1);
  });

  it('annonce une flamme après lecture déjà consommée à la fermeture — la capture a eu lieu PENDANT l’affichage', async () => {
    const h = harness({ entries: [entry(AFTER_READ, { ephemeralExpiresAt: ago(minutes(1)) })] });
    expect(await h.capture([AFTER_READ])).toEqual({ kind: 'recorded', noticedMessageIds: [AFTER_READ] });
    expect(noticesOf(h.created)[0]).toMatchObject({ nature: 'after-read-flame', outcome: 'announced' });
  });

  it('dit la TENTATIVE sur une vue unique ouverte par l’acteur', async () => {
    const h = harness();
    await h.capture([ONCE], { kind: 'recording' });
    expect(noticesOf(h.created)[0]).toMatchObject({ nature: 'view-once', outcome: 'blocked', captureKind: 'recording' });
    expect(h.created[0]).toMatchObject({ content: 'Alice (@alice) a tenté d’enregistrer un message à vue unique — impossible' });
  });

  it('dit qu’un invité est un invité, et prend le surnom dans la conversation', async () => {
    const guest = harness({ actor: actorRow({ userId: null, user: null, displayName: 'Bob' }) });
    await guest.capture([TIMED]);
    expect(noticesOf(guest.created)[0]?.actor).toEqual({ participantId: ACTOR, displayName: 'Bob', isAnonymous: true });
    expect(guest.readCalls[0]).toMatchObject({ reader: { kind: 'anonymous', participantId: ACTOR } });

    const nick = harness({ actor: actorRow({ nickname: 'Ali' }) });
    await nick.capture([TIMED]);
    expect(noticesOf(nick.created)[0]?.actor.displayName).toBe('Ali');
  });

  it('n’emporte AUCUN contenu du message capturé — ni dans la métadonnée, ni dans le texte', async () => {
    const h = harness();
    await h.capture([SECRET]);
    expect(h.created).toHaveLength(1);
    expect(JSON.stringify(h.created[0])).not.toContain('4242');
  });
});

describe('recordContentCapture — ce qui ne s’annonce pas, sans dire pourquoi', () => {
  it('ignore un message système — un avis de capture, qui porte une échéance, ne s’annonce pas capturé (audit #9629, 5)', async () => {
    const notice = message({ id: TIMED, messageType: 'system', senderId: WITNESS, expiresAt: new Date('2026-10-14T12:00:00Z') } as Partial<MessageRow> & { id: string });
    const h = harness({ messages: [notice], entries: [entry(TIMED)] });
    expect(await h.capture([TIMED])).toEqual({ kind: 'recorded', noticedMessageIds: [] });
    expect(h.created).toHaveLength(0);
  });

  it('ignore un message ordinaire, le sien, et celui d’une autre conversation', async () => {
    const h = harness();
    expect(await h.capture([PLAIN, OWN, FOREIGN])).toEqual({ kind: 'recorded', noticedMessageIds: [] });
    expect(h.created).toHaveLength(0);
  });

  it('ignore un message illisible, et juge la lecture avec le masquage illisible REFUSÉ', async () => {
    const h = harness({ mayRead: (id) => id !== TIMED });
    expect(await h.capture([TIMED, ONCE])).toEqual({ kind: 'recorded', noticedMessageIds: [ONCE] });
    expect(h.readCalls.every((call) => call.whenHidingUnreadable === 'refuse')).toBe(true);
    expect(h.readCalls[0]).toMatchObject({ reader: { kind: 'user', userId: USER }, now: NOW });
  });

  it('n’annonce rien d’une source à la projection incomplète — sa nature n’est pas prouvée (A3)', async () => {
    const { isBlurred: _forgotten, ...partial } = DEFAULT_MESSAGES[0];
    const h = harness({ messages: [partial as MessageRow] });
    expect(await h.capture([TIMED])).toEqual({ kind: 'recorded', noticedMessageIds: [] });
    expect(h.created).toHaveLength(0);
  });

  /**
   * #23409 — LA PREUVE EST PARTAGÉE, DONC SON ÉCHEC L'EST AUSSI.
   *
   * Ce témoin disait « refuse un message dont la lecture lève, et juge les
   * autres » : la preuve était relevée PAR MESSAGE, donc une levée n'emportait
   * que son message. Elle est maintenant relevée UNE fois pour la déclaration
   * (`readerMayReadMessages` + un `findMany`), et une levée refuse tous les
   * candidats — fail-closed, comme avant, mais sur la portée du relevé.
   *
   * **L'ESPÉRANCE est INCHANGÉE, et le premier jet de ce lot l'a écrite fausse**
   * (« ~150p contre ~200p ») en comptant trois lectures d'un côté et quatre de
   * l'autre. Le compte juste est le MÊME des deux côtés — même loi, même entrée
   * d'écran, soit `L+E` ≈ 5 — donc avec `q = (L+E)·p` : forme unitaire, chaque
   * message tombe indépendamment, espérance **50·q** ; forme groupée, les
   * cinquante tombent ensemble, espérance **50·q**. Égal par construction. Seule
   * la VARIANCE augmente, et c'est le mauvais côté ici : cinquante victimes
   * privées d'un coup au lieu d'une.
   *
   * **Et aucun client ne le rattrape** — le premier jet l'affirmait aussi, et
   * c'est faux : iOS ne se replie sur REST que dans son `catch`
   * (`ContentCaptureService.swift`), Android `if (!isSuccess && !isFinal)`
   * (`ContentCaptureReporter.kt`). Le rejeu est prescrit pour un ACK PERDU, pas
   * pour une déclaration qui a abouti à zéro avis : un succès termine la
   * tentative.
   *
   * D'où le réessai unique de la preuve, dont le témoin vit plus bas (§ « la
   * preuve groupée et l'échec ») : il ramène l'espérance à 50·q², ce qui rend la
   * forme groupée strictement meilleure au lieu d'égale avec plus de variance.
   * Ce témoin-ci garde la PORTÉE du refus, pas l'arbitrage.
   */
  it('une preuve qui LÈVE refuse tous les candidats de la déclaration — fail-closed sur la portée du relevé', async () => {
    const h = harness({
      mayRead: (id) => {
        if (id === TIMED) throw new Error('mongo down');
        return true;
      },
    });
    expect(await h.capture([TIMED, ONCE])).toEqual({ kind: 'recorded', noticedMessageIds: [] });
    expect(h.created).toHaveLength(0);
  });

  it('un candidat NON annonçable ne fait pas lever la preuve des autres — il n’y entre pas', async () => {
    // `OWN` est écarté sans aucune lecture (c'est le message de l'acteur) : il
    // n'entre pas dans le relevé, donc il ne peut pas le faire échouer.
    const h = harness({ mayRead: (id) => id !== OWN });
    expect(await h.capture([OWN, TIMED])).toEqual({ kind: 'recorded', noticedMessageIds: [TIMED] });
    expect(h.created).toHaveLength(1);
  });

  it('ignore un message REMIS mais jamais lu — une remise n’est pas un affichage (A5)', async () => {
    const h = harness({
      entries: [
        entry(AFTER_READ, { deliveredAt: ago(3 * 86_400_000), readAt: null }),
        entry(TIMED, { readAt: null }),
      ],
    });
    await h.capture([AFTER_READ, TIMED]);
    expect(h.created).toHaveLength(0);
  });

  it('ignore un message jamais servi à l’acteur', async () => {
    const h = harness({ entries: [] });
    await h.capture([TIMED, AFTER_READ, ONCE]);
    expect(h.created).toHaveLength(0);
  });

  it('borne l’annonce d’un éphémère à la fin de son affichage plus la grâce', async () => {
    const within = harness({ entries: [entry(TIMED, { ephemeralExpiresAt: ago(CAPTURE_REPORT_GRACE_MS) })] });
    await within.capture([TIMED]);
    expect(within.created).toHaveLength(1);

    const late = harness({ entries: [entry(TIMED, { ephemeralExpiresAt: ago(CAPTURE_REPORT_GRACE_MS + 1) })] });
    await late.capture([TIMED]);
    expect(late.created).toHaveLength(0);
  });

  it('borne l’annonce depuis la LECTURE même sans aucune échéance — pas un an plus tard (A5)', async () => {
    const legacy = message({ id: TIMED, effectFlags: EPHEMERAL, ephemeralDuration: 60, expiresAt: null });
    const old = harness({ messages: [legacy], entries: [entry(TIMED, { readAt: ago(365 * 86_400_000) })] });
    await old.capture([TIMED]);
    expect(old.created).toHaveLength(0);

    const edge = harness({ messages: [legacy], entries: [entry(TIMED, { readAt: ago(CAPTURE_AFTER_DISPLAY_MAX_MS) })] });
    await edge.capture([TIMED]);
    expect(edge.created).toHaveLength(1);
  });

  it('retombe sur l’échéance du message quand la ligne n’en porte pas', async () => {
    const legacy = message({ id: TIMED, effectFlags: EPHEMERAL, ephemeralDuration: 60, expiresAt: ago(CAPTURE_REPORT_GRACE_MS + 1) });
    const h = harness({ messages: [legacy], entries: [entry(TIMED)] });
    await h.capture([TIMED]);
    expect(h.created).toHaveLength(0);
  });

  it('ignore une vue unique que l’acteur n’a pas ouverte, ou ouverte hors de la fenêtre', async () => {
    const sealed = harness({ entries: [entry(ONCE)] });
    await sealed.capture([ONCE]);
    expect(sealed.created).toHaveLength(0);

    const stale = harness({ entries: [entry(ONCE, { viewedOnceAt: ago(VIEW_ONCE_CAPTURE_WINDOW_MS + 1) })] });
    await stale.capture([ONCE]);
    expect(stale.created).toHaveLength(0);

    const fresh = harness({ entries: [entry(ONCE, { viewedOnceAt: ago(VIEW_ONCE_CAPTURE_WINDOW_MS) })] });
    await fresh.capture([ONCE]);
    expect(fresh.created).toHaveLength(1);
  });
});

describe('wasOnActorScreen — la borne d’affichage, pure (A6)', () => {
  const base = { readAt: null, viewedOnceAt: null, ephemeralExpiresAt: null };

  it('refuse une vue unique sans ouverture, sans lever', () => {
    expect(wasOnActorScreen({ nature: 'view-once', entry: { ...base, readAt: NOW }, messageExpiresAt: null, now: NOW })).toBe(false);
  });

  it('refuse une flamme non lue, même livrée et sans échéance', () => {
    expect(wasOnActorScreen({ nature: 'after-read-flame', entry: base, messageExpiresAt: null, now: NOW })).toBe(false);
  });

  it('refuse une lecture postérieure à l’instant jugé', () => {
    expect(
      wasOnActorScreen({ nature: 'timed-flame', entry: { ...base, readAt: new Date(NOW.getTime() + 1) }, messageExpiresAt: null, now: NOW }),
    ).toBe(false);
  });
});

describe('recordContentCapture — le VRAI readerMayReadMessage (A6)', () => {
  it('annonce un message lisible', async () => {
    const h = harness({ mayRead: 'real' });
    expect(await h.capture([TIMED])).toEqual({ kind: 'recorded', noticedMessageIds: [TIMED] });
  });

  it('refuse un message retiré de la vue de l’acteur', async () => {
    const h = harness({ mayRead: 'real', hiddenForActor: [TIMED] });
    expect(await h.capture([TIMED])).toEqual({ kind: 'recorded', noticedMessageIds: [] });
  });

  it('refuse un message antérieur au plancher d’historique de l’acteur', async () => {
    const h = harness({ mayRead: 'real', actor: actorRow({ historyVisibleFrom: new Date(SENT_AT.getTime() + 1) }) });
    expect(await h.capture([TIMED])).toEqual({ kind: 'recorded', noticedMessageIds: [] });
  });

  it('refuse un message supprimé pour tous', async () => {
    const h = harness({ mayRead: 'real', messages: [{ ...DEFAULT_MESSAGES[0], deletedAt: ago(1) }] });
    expect(await h.capture([TIMED])).toEqual({ kind: 'recorded', noticedMessageIds: [] });
  });
});

describe('recordContentCapture — qui peut déclarer', () => {
  it('refuse un appelant absent, inactif ou banni de la conversation', async () => {
    expect(await harness({ actor: null }).capture([TIMED])).toEqual({ kind: 'not-a-participant' });
    expect(await harness({ actor: actorRow({ isActive: false }) }).capture([TIMED])).toEqual({ kind: 'not-a-participant' });
    expect(await harness({ actor: actorRow({ bannedAt: ago(1) }) }).capture([TIMED])).toEqual({ kind: 'not-a-participant' });
  });

  it('refuse une participation déclarée dans une AUTRE conversation que celle de la capture', async () => {
    expect(await harness().capture([FOREIGN], { conversationId: OTHER_CONV })).toEqual({ kind: 'not-a-participant' });
  });

  it('refuse dans une conversation close, active ou non, sans rien écrire (A2)', async () => {
    const closed = harness({ closed: { isActive: true, closedAt: ago(1) } });
    expect(await closed.capture([TIMED])).toEqual({ kind: 'conversation-closed' });
    expect(closed.created).toHaveLength(0);
    expect(await harness({ closed: { isActive: false, closedAt: null } }).capture([TIMED])).toEqual({ kind: 'conversation-closed' });
  });

  it('refuse quand la conversation est INTROUVABLE, même pour un participant actif orphelin', async () => {
    const h = harness({ closed: null });
    expect(await h.capture([TIMED])).toEqual({ kind: 'conversation-closed' });
    expect(h.created).toHaveLength(0);
  });

  it('refuse quand le budget de déclarations est épuisé', async () => {
    const h = harness({ allowDeclarations: false });
    expect(await h.capture([TIMED])).toEqual({ kind: 'rate-limited' });
    expect(h.created).toHaveLength(0);
  });

  it('compte les déclarations par acteur ET conversation, au vrai limiteur', () => {
    expect(captureRateLimitKey({ actorParticipantId: ACTOR, conversationId: CONV })).toBe(`${ACTOR}:${CONV}`);
  });
});

describe('recordContentCapture — un fait de service, pas un message de l’acteur (#9628)', () => {
  const policies: ReadonlyArray<[string, Record<string, unknown>, Partial<ActorRow>]> = [
    ['canal d’annonces, membre ordinaire', { isAnnouncementChannel: true }, {}],
    ['membre sans droit d’écriture', { defaultWriteRole: 'admin' }, { permissions: { canSendMessages: false } as never }],
    ['mode lent', { slowModeSeconds: 300 }, {}],
    ['fenêtre des nouveaux venus', {}, { joinedAt: ago(minutes(1)) }],
  ];

  it.each(policies)('écrit l’avis malgré la police d’écriture : %s', async (_label, conversation, actor) => {
    const h = harness({ conversation, actor: actorRow(actor) });
    expect(await h.capture([TIMED])).toEqual({ kind: 'recorded', noticedMessageIds: [TIMED] });
    expect(h.created).toHaveLength(1);
  });

  it('ne compte pas dans la cadence de l’acteur : l’avis est `messageSource: system`, que le mode lent ignore', async () => {
    const h = harness({ conversation: { slowModeSeconds: 300 } });
    await h.capture([TIMED]);
    expect(h.created[0]).toMatchObject({ messageSource: 'system' });
  });
});

describe('recordContentCapture — une ligne silencieuse qui meurt (#9629 a, #9630)', () => {
  it('porte une échéance : 24 h après l’échéance globale du message capturé', async () => {
    const h = harness();
    await h.capture([TIMED]);
    const capturedExpiresAt = DEFAULT_MESSAGES[0].expiresAt as Date;
    expect(h.created[0]?.expiresAt).toEqual(new Date(capturedExpiresAt.getTime() + CAPTURE_NOTICE_RETENTION_MS));
  });

  it('porte une échéance : 24 h après l’avis quand le message capturé n’en a pas (vue unique)', async () => {
    const h = harness();
    await h.capture([ONCE]);
    expect(h.created[0]?.expiresAt).toEqual(new Date(NOW.getTime() + CAPTURE_NOTICE_RETENTION_MS));
  });

  it('n’avance pas l’horloge du fil', async () => {
    const h = harness();
    await h.capture([TIMED]);
    expect(h.created).toHaveLength(1);
    expect(h.clockAdvances).toEqual([]);
  });
});

describe('recordContentCapture — à qui l’avis est remis (#9629 b, #9630)', () => {
  it('le remet aux lecteurs du message capturé, et ne fait monter le non-lu que chez son auteur', async () => {
    const h = harness();
    await h.capture([TIMED]);
    const [delivery] = h.deliveries;
    expect(delivery.conversationId).toBe(CONV);
    expect(delivery.message).toBe(h.created[0]);
    expect(delivery.recipients.map((r) => r.id).sort()).toEqual([ACTOR, SENDER, WITNESS].sort());
    expect(delivery.unreadRecipients.map((r) => r.id)).toEqual([SENDER]);
  });

  it('ne le remet pas à un membre dont le plancher cache le message capturé', async () => {
    const h = harness({
      members: [
        { id: ACTOR, userId: USER, role: 'member', joinedAt: new Date('2026-01-01T00:00:00Z') },
        { id: SENDER, userId: 'u-sender', role: 'member', joinedAt: new Date('2026-01-01T00:00:00Z') },
        { id: WITNESS, userId: 'u-witness', role: 'member', joinedAt: new Date('2026-01-01T00:00:00Z'), historyVisibleFrom: new Date(SENT_AT.getTime() + 1) },
      ],
    });
    await h.capture([TIMED]);
    expect(h.deliveries[0]?.recipients.map((r) => r.id).sort()).toEqual([ACTOR, SENDER].sort());
  });

  it('dans un canal d’annonces, ne le remet qu’à l’auteur, aux modérateurs et à celui qui capture', async () => {
    const h = harness({
      conversation: { isAnnouncementChannel: true },
      members: [
        { id: ACTOR, userId: USER, role: 'member', joinedAt: new Date('2026-01-01T00:00:00Z') },
        { id: SENDER, userId: 'u-sender', role: 'admin', joinedAt: new Date('2026-01-01T00:00:00Z') },
        { id: WITNESS, userId: 'u-witness', role: 'member', joinedAt: new Date('2026-01-01T00:00:00Z') },
      ],
    });
    await h.capture([TIMED]);
    expect(h.deliveries[0]?.recipients.map((r) => r.id).sort()).toEqual([ACTOR, SENDER].sort());
  });

  it('une remise qui échoue n’annule pas l’avis écrit', async () => {
    const h = harness({ failDeliver: true });
    expect(await h.capture([TIMED])).toEqual({ kind: 'recorded', noticedMessageIds: [TIMED] });
    expect(h.created).toHaveLength(1);
  });
});
