/**
 * CE QUE COÛTE UNE DÉCLARATION DE CAPTURE — les budgets, et eux seuls.
 *
 * Une annonce par (acteur, message, sorte) et ses plafonds (audit A1) · combien
 * de captures et combien de temps (#18830) · le budget d'une déclaration REJOUÉE
 * (#23402) · les deux sens du jeton horaire, rendu quand la base refuse
 * l'écriture et consommé quand l'avis est écrit puis scellé (#23406) · et son
 * indépendance au verdict des voisins, avec la preuve relevée UNE fois (#23409).
 *
 * **Ce qui s'annonce et à qui est l'autre moitié**, dans
 * `contentCaptureNotices.test.ts`. Découpage de #23480 ; monde partagé dans
 * `support/contentCaptureWorld.ts`.
 *
 * @jest-environment node
 */

import { describe, it, expect, afterEach } from '@jest/globals';

import { MAX_CAPTURE_COUNT, MAX_NOTICES_PER_REPORT, captureRateLimitKey, recordContentCapture } from '../contentCaptureNotices';
import { SOCKET_RATE_LIMITS, SocketRateLimiter } from '../../../utils/socket-rate-limiter';
import {
  ACTOR,
  AFTER_READ,
  CONV,
  EPHEMERAL,
  NOW,
  OWN,
  PLAIN,
  SECRET,
  SENT_AT,
  TIMED,
  entry,
  flame,
  harness,
  many,
  message,
  noticesOf,
  releaseLimiters,
} from './support/contentCaptureWorld';

afterEach(releaseLimiters);

describe('recordContentCapture — une annonce par (acteur, message, sorte), et des plafonds (A1)', () => {
  it('ne réannonce jamais le même message pour la même sorte de capture, quel que soit captureId ou le temps qui passe', async () => {
    const h = harness({ messages: [flame(TIMED)], entries: [entry(TIMED)] });
    for (let i = 0; i < 40; i += 1) {
      h.clock.now = new Date(NOW.getTime() + i * 31_000);
      h.limiter.reset(captureRateLimitKey({ actorParticipantId: ACTOR, conversationId: CONV }), SOCKET_RATE_LIMITS.MESSAGE_CAPTURE);
      h.limiter.reset(captureRateLimitKey({ actorParticipantId: ACTOR, conversationId: CONV }), SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY);
      // eslint-disable-next-line no-await-in-loop
      const outcome = await h.capture([TIMED], { captureId: `shot-${String(i).padStart(8, '0')}` });
      expect(outcome).toEqual({ kind: 'recorded', noticedMessageIds: [TIMED] });
    }
    expect(h.created).toHaveLength(1);
  });

  it('annonce l’enregistrement à part de la capture photo, mais pas deux fois', async () => {
    const h = harness({ messages: [flame(TIMED)], entries: [entry(TIMED)] });
    await h.capture([TIMED], { kind: 'screenshot' });
    await h.capture([TIMED], { kind: 'recording', captureId: 'rec-0000001' });
    await h.capture([TIMED], { kind: 'recording', captureId: 'rec-0000002' });
    expect(noticesOf(h.created).map((n) => n?.captureKind)).toEqual(['screenshot', 'recording']);
  });

  it(`n’écrit pas plus de ${MAX_NOTICES_PER_REPORT} avis pour une déclaration de 50 flammes`, async () => {
    const ids = many(50);
    const h = harness({ messages: ids.map(flame), entries: ids.map((id) => entry(id)) });
    const outcome = await h.capture(ids);
    expect(h.created).toHaveLength(MAX_NOTICES_PER_REPORT);
    expect(h.deliveries).toHaveLength(MAX_NOTICES_PER_REPORT);
    expect(outcome).toEqual({ kind: 'recorded', noticedMessageIds: ids.slice(0, MAX_NOTICES_PER_REPORT) });
  });

  it('n’écrit pas plus que le budget horaire par acteur et conversation, même en six déclarations', async () => {
    const ids = many(300);
    const h = harness({ messages: ids.map(flame), entries: ids.map((id) => entry(id)) });
    const outcomes = [];
    for (let i = 0; i < 6; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      outcomes.push(await h.capture(ids.slice(i * 50, i * 50 + 50), { captureId: `shot-real-${i}xx` }));
    }
    expect(outcomes.every((o) => o.kind === 'recorded')).toBe(true);
    expect(h.created).toHaveLength(SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY.maxRequests);
  });

  it('un message refusé par le budget horaire reste annonçable plus tard (sa clé est libérée)', async () => {
    const ids = many(SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY.maxRequests + 1);
    const h = harness({ messages: ids.map(flame), entries: ids.map((id) => entry(id)) });
    for (let i = 0; i < ids.length; i += MAX_NOTICES_PER_REPORT) {
      // eslint-disable-next-line no-await-in-loop
      await h.capture(ids.slice(i, i + MAX_NOTICES_PER_REPORT));
    }
    const last = ids[ids.length - 1];
    expect(noticesOf(h.created).map((n) => n?.capturedMessageId)).not.toContain(last);

    h.limiter.reset(captureRateLimitKey({ actorParticipantId: ACTOR, conversationId: CONV }), SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY);
    expect(await h.capture([last])).toEqual({ kind: 'recorded', noticedMessageIds: [last] });
  });

  it('une écriture échouée ne compte pas comme annoncée, et laisse le réessai l’écrire', async () => {
    const h = harness({ failWrites: true });
    expect(await h.capture([TIMED])).toEqual({ kind: 'recorded', noticedMessageIds: [] });
    h.control.failWrites = false;
    expect(await h.capture([TIMED])).toEqual({ kind: 'recorded', noticedMessageIds: [TIMED] });
    expect(h.created).toHaveLength(1);
  });
});

describe('recordContentCapture — combien de captures, combien de temps (#18830)', () => {
  const flameWorld = () => harness({ messages: [flame(TIMED)], entries: [entry(TIMED)] });

  it('compte une capture DISTINCTE sur l’avis existant, le réécrit et le remet de nouveau', async () => {
    const h = flameWorld();
    await h.capture([TIMED], { captureId: 'shot-0000001' });
    await h.capture([TIMED], { captureId: 'shot-0000002' });
    await h.capture([TIMED], { captureId: 'shot-0000003' });

    expect(h.created).toHaveLength(1);
    expect(noticesOf(h.created)[0]).toMatchObject({ captureKind: 'screenshot', count: 3 });
    expect(h.created[0].content).toBe('Alice (@alice) a capturé l’éphémère du 07/10/2026 à 11:58 (UTC) · 3 captures');
    expect(h.deliveries).toHaveLength(3);
    expect(h.deliveries.map((d) => (d.message as { id: string }).id)).toEqual(['sys-0', 'sys-0', 'sys-0']);
  });

  it('ne compte pas deux fois la même capture redéclarée, ni une capture sans identifiant', async () => {
    const h = flameWorld();
    await h.capture([TIMED], { captureId: 'shot-0000001' });
    await h.capture([TIMED], { captureId: 'shot-0000001' });
    await h.capture([TIMED], { captureId: null });
    expect(noticesOf(h.created)[0]?.count).toBeUndefined();
    expect(h.updates).toHaveLength(0);
    expect(h.deliveries).toHaveLength(1);
  });

  it('additionne la durée déclarée à la fin de chaque enregistrement, une fois par enregistrement', async () => {
    const h = flameWorld();
    await h.capture([TIMED], { kind: 'recording', captureId: 'rec-0000001' });
    await h.capture([TIMED], { kind: 'recording', captureId: 'rec-0000001', recordingSeconds: 65 });
    await h.capture([TIMED], { kind: 'recording', captureId: 'rec-0000001', recordingSeconds: 65 });
    expect(noticesOf(h.created)[0]).toMatchObject({ captureKind: 'recording', recordedSeconds: 65 });
    expect(noticesOf(h.created)[0]?.count).toBeUndefined();

    await h.capture([TIMED], { kind: 'recording', captureId: 'rec-0000002', recordingSeconds: 30 });
    expect(noticesOf(h.created)[0]).toMatchObject({ count: 2, recordedSeconds: 95 });
    expect(h.created[0].content).toContain('· 2 enregistrements · durée 1 min 35 s');
  });

  it('écrit la durée d’un enregistrement déclaré seulement à sa fin', async () => {
    const h = flameWorld();
    await h.capture([TIMED], { kind: 'recording', captureId: 'rec-0000009', recordingSeconds: 12 });
    expect(noticesOf(h.created)[0]).toMatchObject({ recordedSeconds: 12 });
    await h.capture([TIMED], { kind: 'recording', captureId: 'rec-0000009', recordingSeconds: 12 });
    expect(noticesOf(h.created)[0]).toMatchObject({ recordedSeconds: 12 });
  });

  it('n’ajoute pas de durée à une capture photo', async () => {
    const h = flameWorld();
    await h.capture([TIMED], { captureId: 'shot-0000001', recordingSeconds: 40 });
    expect(noticesOf(h.created)[0]?.recordedSeconds).toBeUndefined();
  });

  it('ne touche pas un avis supprimé, et ne recrée rien', async () => {
    const h = flameWorld();
    await h.capture([TIMED], { captureId: 'shot-0000001' });
    h.created[0] = { ...h.created[0], deletedAt: NOW };
    await h.capture([TIMED], { captureId: 'shot-0000002' });
    expect(h.created).toHaveLength(1);
    expect(h.updates).toHaveLength(0);
  });

  it('compte la réécriture dans le budget horaire des avis (audit #18830, 2)', async () => {
    const h = flameWorld();
    const max = SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY.maxRequests;
    for (let i = 0; i < max + 5; i += 1) {
      h.limiter.reset(captureRateLimitKey({ actorParticipantId: ACTOR, conversationId: CONV }), SOCKET_RATE_LIMITS.MESSAGE_CAPTURE);
      // eslint-disable-next-line no-await-in-loop
      await h.capture([TIMED], { captureId: `shot-${String(i).padStart(8, '0')}` });
    }
    expect(h.deliveries).toHaveLength(max);
    expect(noticesOf(h.created)[0]?.count).toBe(max);
  });

  it('un budget épuisé ne perd ni la capture ni sa durée : le réessai les compte (audit #18830, a)', async () => {
    const h = flameWorld();
    const key = captureRateLimitKey({ actorParticipantId: ACTOR, conversationId: CONV });
    await h.capture([TIMED], { kind: 'recording', captureId: 'rec-0000001' });
    for (let i = 0; i < SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY.maxRequests; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await h.limiter.checkLimit(key, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY);
    }
    expect(await h.capture([TIMED], { kind: 'recording', captureId: 'rec-0000001', recordingSeconds: 40 })).toEqual({ kind: 'recorded', noticedMessageIds: [] });
    h.limiter.reset(key, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY);
    h.limiter.reset(key, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE);
    await h.capture([TIMED], { kind: 'recording', captureId: 'rec-0000001', recordingSeconds: 40 });
    expect(noticesOf(h.created)[0]?.recordedSeconds).toBe(40);
  });

  it(`plafonne le compte à ${MAX_CAPTURE_COUNT} (audit #18830, 3)`, async () => {
    const h = flameWorld();
    for (let i = 0; i < MAX_CAPTURE_COUNT + 3; i += 1) {
      h.limiter.reset(captureRateLimitKey({ actorParticipantId: ACTOR, conversationId: CONV }), SOCKET_RATE_LIMITS.MESSAGE_CAPTURE);
      h.limiter.reset(captureRateLimitKey({ actorParticipantId: ACTOR, conversationId: CONV }), SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY);
      // eslint-disable-next-line no-await-in-loop
      await h.capture([TIMED], { captureId: `shot-${String(i).padStart(8, '0')}` });
    }
    expect(noticesOf(h.created)[0]?.count).toBe(MAX_CAPTURE_COUNT);
  });

  it('ne compte pas plus de durée que le message n’a d’existence (audit #18830, 3)', async () => {
    const h = flameWorld();
    await h.capture([TIMED], { kind: 'recording', captureId: 'rec-0000001', recordingSeconds: 86_400 });
    expect(noticesOf(h.created)[0]?.recordedSeconds).toBe((NOW.getTime() - SENT_AT.getTime()) / 1000);
  });

  it('n’emporte toujours aucun contenu du message capturé', async () => {
    const h = harness();
    await h.capture([SECRET], { captureId: 'shot-0000001' });
    await h.capture([SECRET], { captureId: 'shot-0000002' });
    expect(JSON.stringify(h.created)).not.toContain('4242');
  });
});

describe('recordContentCapture — le budget d’une déclaration REJOUÉE (#23402)', () => {
  const KEY = captureRateLimitKey({ actorParticipantId: ACTOR, conversationId: CONV });

  it('cinq rejeux de la MÊME capture ne ferment pas l’annonce de la capture suivante', async () => {
    const h = harness();

    expect(await h.capture([TIMED], { captureId: 'shot-0000001' })).toEqual({
      kind: 'recorded',
      noticedMessageIds: [TIMED],
    });
    expect(h.created).toHaveLength(1);

    for (let i = 0; i < SOCKET_RATE_LIMITS.MESSAGE_CAPTURE.maxRequests - 1; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      expect(await h.capture([TIMED], { captureId: 'shot-0000001' })).toEqual({
        kind: 'recorded',
        noticedMessageIds: [TIMED],
      });
    }
    expect(h.created).toHaveLength(1);
    expect(h.updates).toHaveLength(0);

    const next = await h.capture([AFTER_READ], { captureId: 'shot-0000002' });
    expect(next).toEqual({ kind: 'recorded', noticedMessageIds: [AFTER_READ] });
    expect(h.created).toHaveLength(2);
  });

  it('ne rend RIEN à une déclaration qui n’annonce rien — sonder le juge reste payant', async () => {
    const h = harness();

    for (let i = 0; i < SOCKET_RATE_LIMITS.MESSAGE_CAPTURE.maxRequests; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      expect(await h.capture([OWN], { captureId: `shot-${String(i).padStart(8, '0')}` })).toEqual({
        kind: 'recorded',
        noticedMessageIds: [],
      });
    }

    expect(await h.capture([TIMED], { captureId: 'shot-0000099' })).toEqual({ kind: 'rate-limited' });
    expect(h.created).toHaveLength(0);
  });

  it('ne rend rien à une déclaration MIXTE — un message déjà annoncé plus une sonde (audit adversarial)', async () => {
    const h = harness();
    await h.capture([TIMED], { captureId: 'shot-0000001' });
    expect(h.created).toHaveLength(1);
    await h.limiter.reset(KEY, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE);

    // `OWN` est un message de l'acteur : `judge` l'écarte, donc il ne pousse
    // aucun `attempt` — mais il a COÛTÉ ses lectures. Une déclaration qui mêle
    // un rejeu à des sondes n'est pas un rejeu, et ne se rend pas : sans quoi
    // une sentinelle déjà annoncée ferait voyager quarante-neuf sondes
    // gratuitement (`CONTENT_CAPTURE_MAX_MESSAGES` vaut 50).
    await h.capture([TIMED, OWN], { captureId: 'shot-0000001' });
    expect((await h.limiter.getRateLimitInfo(KEY, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE)).count).toBe(1);
    expect(h.created).toHaveLength(1);
  });

  it('ne brûle pas le budget HORAIRE des avis sur un rejeu — le second site de débit (#23402, 2e constat)', async () => {
    const h = harness();
    await h.capture([TIMED], { captureId: 'shot-0000001' });
    expect(h.created).toHaveLength(1);

    // L'avis écrit a coûté UN jeton horaire, dans `noticeOne`. Les rejeux
    // passent par `tallyOnExistingNotice`, qui débite AVANT sa garde de no-op :
    // sans rendu, cinq rejeux emportent cinq des trente jetons de l'HEURE.
    for (let i = 0; i < 5; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await h.capture([TIMED], { captureId: 'shot-0000001' });
    }
    expect(h.created).toHaveLength(1);
    expect(h.updates).toHaveLength(0);

    const hourly = await h.limiter.getRateLimitInfo(KEY, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY);
    expect(hourly.count).toBe(1);
  });

  it('rend le jeton SOUS l’allocation de rejeu, et le garde AU-DELÀ — la dégradation est monotone', async () => {
    const h = harness();
    await h.capture([TIMED], { captureId: 'shot-0000001' });
    await h.limiter.reset(KEY, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE);

    // SOUS l'allocation : le rejeu ne laisse aucun jeton derrière lui.
    await h.capture([TIMED], { captureId: 'shot-0000001' });
    expect((await h.limiter.getRateLimitInfo(KEY, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE)).count).toBe(0);

    // On épuise l'allocation — elle seule, le seau de déclaration restant vide.
    for (let i = 1; i < SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_REPLAY.maxRequests; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await h.capture([TIMED], { captureId: 'shot-0000001' });
      // eslint-disable-next-line no-await-in-loop
      await h.limiter.reset(KEY, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE);
    }

    // AU-DELÀ : le rejeu paie, exactement comme avant ce lot.
    await h.capture([TIMED], { captureId: 'shot-0000001' });
    expect((await h.limiter.getRateLimitInfo(KEY, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE)).count).toBe(1);
  });
});

/**
 * #23408 — `already-noticed` RECOUVRAIT CINQ SITUATIONS, DONT TROIS NE SONT PAS
 * DES REJEUX, et le rendu de #23402 s'appuyait sur le NOM.
 *
 * « Ce site rend `already-noticed` » est vérifiable ; « `already-noticed`
 * signifie rejeu » est faux. Le verdict dit désormais LAQUELLE des cinq il
 * décrit, et **seul `replayed` ouvre le rendu de la déclaration** — les quatre
 * autres paient, exactement comme avant #23402 (dégradation monotone).
 *
 * Les témoins ci-dessous mesurent le SEAU, jamais le verdict : un type honnête
 * dont personne ne lit le cas ne corrige rien.
 */
describe('recordContentCapture — le verdict dit LAQUELLE de ses cinq situations il décrit (#23408)', () => {
  const KEY = captureRateLimitKey({ actorParticipantId: ACTOR, conversationId: CONV });
  const spent = async (h: ReturnType<typeof harness>) =>
    (await h.limiter.getRateLimitInfo(KEY, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE)).count;

  /** Un avis écrit, puis le seau de déclaration remis à zéro : la base des quatre témoins. */
  const noticed = async () => {
    const h = harness();
    await h.capture([TIMED], { captureId: 'shot-0000001' });
    expect(h.created).toHaveLength(1);
    await h.limiter.reset(KEY, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE);
    return h;
  };

  it('`replayed` — le rejeu vrai, et le SEUL qui ouvre le rendu', async () => {
    const h = await noticed();
    await h.capture([TIMED], { captureId: 'shot-0000001' });
    expect(h.updates).toHaveLength(0);
    expect(await spent(h)).toBe(0);
  });

  it('`notice-gone` — un avis MORT ne rend pas la déclaration remboursable (fenêtre de 24 h)', async () => {
    const h = await noticed();

    // La clé « déjà annoncé » vit ~48 h et l'avis 24 h : il existe, pour chaque
    // message capturé, une fenêtre où l'onceKey SURVIT à l'avis. C'est un état
    // normal du produit, atteignable sans aucun montage — et ce n'est pas un
    // rejeu : rien n'est compté sur rien.
    h.created[0].deletedAt = NOW;

    await h.capture([TIMED], { captureId: 'shot-0000002' });
    expect(h.updates).toHaveLength(0);
    expect(await spent(h)).toBe(1);
  });

  it(`\`count-capped\` — au plafond de ${MAX_CAPTURE_COUNT}, une capture NEUVE n’est pas remboursée`, async () => {
    const h = await noticed();

    // À `count` = MAX_CAPTURE_COUNT, `isNewCapture` est faux par
    // COURT-CIRCUIT — la clé du compte n'est même pas consommée — et
    // `seconds === 0` pour une photo. L'ancien verdict disait « déjà annoncé »
    // d'une capture genuinement neuve, et la rendait gratuite : un captureId
    // neuf à chaque fois suffisait.
    (h.created[0].metadata as { count?: number }).count = MAX_CAPTURE_COUNT;

    await h.capture([TIMED], { captureId: 'shot-0000003' });
    expect(h.updates).toHaveLength(0);
    expect(await spent(h)).toBe(1);
  });

  it('`write-failed` — la réécriture a levé : le jeton HORAIRE se rend, celui de la DÉCLARATION reste payé', async () => {
    const h = await noticed();
    const hourlyBefore = (await h.limiter.getRateLimitInfo(KEY, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY)).count;
    h.control.failUpdates = true;

    await h.capture([TIMED], { captureId: 'shot-0000004' });

    // Deux doctrines, deux sorts, et les confondre est exactement ce que
    // #23408 reproche au nom unique : un débit dont l'ÉCRITURE n'a pas eu lieu
    // se rend (#20795, #23406) ; le rendu de la DÉCLARATION est borné par une
    // allocation de REJEU, et un échec de base n'est pas un rejeu.
    expect((await h.limiter.getRateLimitInfo(KEY, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY)).count).toBe(hourlyBefore);
    expect(await spent(h)).toBe(1);
  });

  it('`unidentified` — sans captureId déclarée, rien ne prouve un rejeu : la déclaration paie', async () => {
    const h = await noticed();
    await h.capture([TIMED], { captureId: null });
    expect(h.updates).toHaveLength(0);
    expect(await spent(h)).toBe(1);
  });
});

/**
 * #23406 — UN AVIS QUE LA BASE A REFUSÉ D'ÉCRIRE REND SON JETON HORAIRE.
 *
 * `noticeOne` consomme un jeton de `MESSAGE_CAPTURE_NOTICES_HOURLY` (**30 par
 * HEURE**, par acteur et par conversation) PUIS écrit l'avis. Quand l'écriture
 * échoue, la clé « déjà annoncé » est libérée et le jeton restait consommé.
 *
 * Ce n'est pas la classe de #21945 / #22036 / #23402 (« un geste idempotent ne
 * paie pas ») : le geste n'a rien d'idempotent. C'est la famille
 * `givenBackOnFailure` (#20795) — *un débit accepté dont l'écriture n'a PAS eu
 * lieu se rend* — et l'allocation de REJEU n'y a aucun sens, d'où un rendu
 * DIRECT plutôt que par `budget.rendre`.
 *
 * **Et la gravité se lit sur la SÉRIE, pas sur le coup.** Une écriture n'échoue
 * pas une fois : elle échoue en série (base indisponible, réplique en retard),
 * et le budget étant horaire, une rafale d'échecs fermait la fenêtre d'une
 * HEURE ENTIÈRE pour un acteur dont aucun avis n'a été écrit. Une panne de base
 * se transformait en perte d'annonce de confidentialité qui SURVIT à la panne.
 */
describe('un avis que la base a refusé d’écrire rend son jeton horaire (#23406)', () => {
  const hourlyKey = () => captureRateLimitKey({ actorParticipantId: ACTOR, conversationId: CONV });
  const hourlyCount = async (h: ReturnType<typeof harness>) =>
    (await h.limiter.getRateLimitInfo(hourlyKey(), SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY)).count;

  it('UNE écriture qui lève ne consomme pas la fenêtre horaire', async () => {
    const h = harness({ messages: [flame(TIMED)], entries: [entry(TIMED)], failWrites: true });

    await h.capture([TIMED]);

    expect(h.created).toHaveLength(0);
    expect(await hourlyCount(h)).toBe(0);
  });

  it('une SÉRIE d’échecs ne ferme pas la fenêtre : l’avis suivant, lui, s’écrit', async () => {
    const ids = Array.from({ length: 40 }, (_, i) => `507f1f77bcf86cd7994${String(390 + i).padStart(5, '0')}`);
    const h = harness({
      messages: ids.map((id) => flame(id)),
      entries: ids.map((id) => entry(id)),
      failWrites: true,
    });

    for (let i = 0; i < 35; i += 1) {
      h.limiter.reset(hourlyKey(), SOCKET_RATE_LIMITS.MESSAGE_CAPTURE);
      // eslint-disable-next-line no-await-in-loop
      await h.capture([ids[i] as string], { captureId: `shot-fail-${String(i).padStart(3, '0')}` });
    }
    expect(h.created).toHaveLength(0);

    h.control.failWrites = false;
    h.limiter.reset(hourlyKey(), SOCKET_RATE_LIMITS.MESSAGE_CAPTURE);
    await h.capture([ids[35] as string], { captureId: 'shot-ok-000' });

    expect(h.created).toHaveLength(1);
  });

  it('un avis ÉCRIT paie son jeton — le rendu n’est pas automatique', async () => {
    const h = harness({ messages: [flame(TIMED)], entries: [entry(TIMED)] });

    await h.capture([TIMED]);

    expect(h.created).toHaveLength(1);
    expect(await hourlyCount(h)).toBe(1);
  });

  it('un REFUS du budget horaire ne rend rien (#20795) — sonder un seau plein resterait gratuit', async () => {
    const h = harness({ messages: [flame(TIMED)], entries: [entry(TIMED)] });
    const plafond = SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY.maxRequests;
    for (let i = 0; i < plafond; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await h.limiter.spend(hourlyKey(), SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY);
    }

    await h.capture([TIMED]);

    expect(h.created).toHaveLength(0);
    expect(await hourlyCount(h)).toBeGreaterThanOrEqual(plafond);
  });
});

/**
 * #23406, l'autre moitié — UN AVIS ÉCRIT PUIS SCELLÉ NE REND PAS SON JETON.
 *
 * `postSystemNotice` rend `null` pour deux situations, et c'est tout le sujet du
 * lot : la seconde est un avis **parfaitement écrit**, scellé parce que la
 * conversation est obsolète (#14643). Le geste a écrit ; il paie.
 *
 * L'arbitrage se décide sur CELA SEUL, et pas sur une surface d'abus : cet état
 * n'est atteignable que par la COURSE de #14643 (déclaration admise sur une
 * conversation vivante, obsolétée pendant la composition). `Conversation.deletedAt`
 * a un SEUL écrivain, qui le pose dans le même `data` qu'`isActive: false` et
 * `closedAt` — donc la garde d'entrée refuse la déclaration suivante, et personne
 * ne peut boucler sur ce chemin.
 *
 * La première rédaction de ce lot affirmait l'inverse (« atteignable à volonté,
 * la garde ne lit pas `deletedAt` »). Mesuré FAUX le jour même : la garde lit
 * `isActive`/`closedAt`, que l'obsolescence pose. Le verdict ne change pas, sa
 * raison change — et c'est le genre de justification qui coûte plus cher que
 * son absence, parce qu'elle envoie le lot suivant chercher une fuite qui
 * n'existe pas.
 */
describe('un avis écrit puis SCELLÉ paie son jeton (#23406)', () => {
  it('conversation obsolète : la ligne est écrite, scellée, et le jeton horaire reste consommé', async () => {
    const h = harness({
      messages: [flame(TIMED)],
      entries: [entry(TIMED)],
      conversation: { deletedAt: new Date('2026-10-01T00:00:00Z') },
    });

    await h.capture([TIMED]);

    /* La ligne a bien été CRÉÉE — c'est ce qui distingue ce cas du précédent. */
    expect(h.created).toHaveLength(1);
    expect(h.created[0]).toMatchObject({ deletedAt: new Date('2026-10-01T00:00:00Z') });
    expect(h.deliveries).toHaveLength(0);
    const compte = (
      await h.limiter.getRateLimitInfo(
        captureRateLimitKey({ actorParticipantId: ACTOR, conversationId: CONV }),
        SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY,
      )
    ).count;
    expect(compte).toBe(1);
  });
});

/**
 * #23409 — UN JETON HORAIRE PRIS POUR UN MESSAGE QUI N'A RIEN ÉCRIT NE DÉPEND
 * PLUS DU VERDICT DE SES VOISINS.
 *
 * Le rendu posé par #23402 est gouverné par la DÉCLARATION entière : un jeton
 * collecté pour un message précis est jeté dès qu'un voisin a écrit, ou dès que
 * la boucle s'arrête. Deux symptômes, et le second perd un avis.
 *
 * Le premier est une imprécision : en déclaration MIXTE, le jeton du no-op est
 * collecté puis abandonné.
 *
 * Le second est le préjudice que #23402 invoque POUR SE JUSTIFIER, resté
 * atteignable par le rejeu même que ce lot existe pour absorber : à seau
 * horaire presque plein, un seul rejeu de deux messages déjà annoncés épingle
 * le plafond — le premier no-op prend l'avant-dernier jeton, le second est
 * refusé, la boucle `break`, et rien n'est rendu. **La capture suivante, neuve
 * et légitime, n'écrit plus aucun avis** : la victime n'apprend pas que son
 * contenu éphémère a été capturé (#9617).
 */
describe('recordContentCapture — le jeton horaire ne dépend pas du verdict des voisins (#23409)', () => {
  const KEY = captureRateLimitKey({ actorParticipantId: ACTOR, conversationId: CONV });
  const HOURLY = SOCKET_RATE_LIMITS.MESSAGE_CAPTURE_NOTICES_HOURLY;
  const hourlyCount = async (h: { limiter: SocketRateLimiter }) =>
    (await h.limiter.getRateLimitInfo(KEY, HOURLY)).count;

  it("déclaration MIXTE : le jeton du no-op ne reste pas pris parce qu'un VOISIN a écrit", async () => {
    const h = harness();
    expect(await h.capture([TIMED], { captureId: 'shot-0000001' })).toEqual({
      kind: 'recorded',
      noticedMessageIds: [TIMED],
    });
    expect(await hourlyCount(h)).toBe(1);
    await h.limiter.reset(KEY, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE);

    // `TIMED` est un rejeu pur (il passe par `tallyOnExistingNotice`, qui ne
    // réécrit rien) ; `AFTER_READ` est neuf et écrit. L'honnête est donc DEUX
    // jetons horaires : celui du premier avis, celui du second. Le jeton pris
    // par le no-op de `TIMED` doit être rendu — il n'a rien écrit, et le
    // verdict de son voisin ne le concerne pas.
    expect(await h.capture([TIMED, AFTER_READ], { captureId: 'shot-0000001' })).toEqual({
      kind: 'recorded',
      noticedMessageIds: [TIMED, AFTER_READ],
    });
    expect(h.created).toHaveLength(2);
    expect(await hourlyCount(h)).toBe(2);
  });

  it("ÉPINGLAGE : un rejeu à seau presque plein ne ferme pas la capture légitime SUIVANTE", async () => {
    const h = harness();

    // Deux avis écrits sous le MÊME `captureId` : le rejeu pourra les rejouer
    // tous les deux en une déclaration.
    expect(await h.capture([TIMED, AFTER_READ], { captureId: 'shot-0000001' })).toEqual({
      kind: 'recorded',
      noticedMessageIds: [TIMED, AFTER_READ],
    });
    expect(h.created).toHaveLength(2);
    expect(await hourlyCount(h)).toBe(2);

    // On amène le seau de l'HEURE à 29 : vingt-neuf avis légitimes dans
    // l'heure, ce qui est le cas nominal d'un acteur bavard, pas un montage.
    for (let i = await hourlyCount(h); i < HOURLY.maxRequests - 1; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await h.limiter.spend(KEY, HOURLY);
    }
    expect(await hourlyCount(h)).toBe(HOURLY.maxRequests - 1);
    await h.limiter.reset(KEY, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE);

    // LE REJEU. Il n'écrit rien et ne diffuse rien. Le premier no-op prend le
    // 30e jeton, le second demande le 31e : refusé. Rien de ce qu'il a pris ne
    // doit rester pris.
    await h.capture([TIMED, AFTER_READ], { captureId: 'shot-0000001' });
    expect(h.created).toHaveLength(2);
    expect(h.updates).toHaveLength(0);
    expect(await hourlyCount(h)).toBe(HOURLY.maxRequests - 1);

    // LA CAPTURE SUIVANTE, neuve et légitime. C'est elle que le défaut perd.
    await h.limiter.reset(KEY, SOCKET_RATE_LIMITS.MESSAGE_CAPTURE);
    expect(await h.capture([SECRET], { captureId: 'shot-0000002' })).toEqual({
      kind: 'recorded',
      noticedMessageIds: [SECRET],
    });
    expect(h.created).toHaveLength(3);
  });
});

/**
 * #23409, LE REMÈDE DE FOND — LA PREUVE NE COÛTE PLUS CE QUE LA DÉCLARATION
 * DÉCLARE.
 *
 * `judge` appelait la forme UNITAIRE `readerMayReadMessage` dans la boucle,
 * alors que `readerMayReadMessages` existe et que son doc-comment dit exactement
 * pourquoi : « Cent messages coûtent les mêmes lectures qu'un seul, au lieu de
 * trois cents ». Avec l'entrée d'écran groupée, une déclaration coûte DEUX
 * INTERROGATIONS, quel que soit le nombre de messages — là où cinquante
 * messages en faisaient cent.
 *
 * Attention au mot : ce témoin compte les interrogations au point d'injection
 * (`readCalls`, `entryReads`), PAS les lectures de base. En lectures, la loi
 * vaut 4 pour un inscrit sans lien, 5 derrière un lien de partage et 2 à 3 pour
 * un invité anonyme (figées par `messageReadAccess.batch.test.ts`) — donc ~5
 * pour la déclaration entière, contre ~250 avant. Le premier jet de ce lot
 * écrivait « deux lectures », ce qui confondait les deux unités.
 *
 * C'est ce coût qui faisait de ce chemin le plus cher de la famille des budgets
 * (~4 800 lectures par minute contre ~240 et ~360 pour ses aînés), donc la
 * raison d'être de l'arithmétique de rendu construite autour.
 *
 * Le témoin porte sur l'INVARIANCE, pas sur un chiffre : un chiffre de lectures
 * dérive au premier `select` ajouté, l'invariance est la propriété.
 */
describe('recordContentCapture — la preuve est relevée UNE fois, quel que soit le nombre de messages (#23409)', () => {
  const flames = (count: number) =>
    Array.from({ length: count }, (_, i) => flame(`66${String(i).padStart(22, '0')}`));

  it('cinquante messages déclarés ⇒ UNE interrogation de la loi de lecture, UNE de l’entrée d’écran', async () => {
    const messages = flames(50);
    const h = harness({ messages, entries: messages.map((m) => entry(m.id)) });

    await h.capture(messages.map((m) => m.id));

    expect(h.readCalls).toHaveLength(1);
    expect(h.entryReads).toEqual([50]);
  });

  /**
   * Celui-ci NE PEUT PAS TOMBER, et c'est écrit pour qu'on ne le compte pas
   * comme une garde : à un seul candidat, la forme groupée et la forme unitaire
   * rendent le même nombre de lectures. C'est la règle du dépôt — « un témoin de
   * RANG s'écrit sur un rang AUTRE que le premier » — appliquée à un CARDINAL.
   * Il vaut comme l'autre moitié de l'invariance, pas comme sa preuve ; c'est le
   * témoin des cinquante qui rougit sous la mutation (mesuré).
   */
  it('un seul message déclaré coûte la MÊME chose que cinquante — c’est l’invariance qui est la propriété', async () => {
    const un = flames(1);
    const h = harness({ messages: un, entries: un.map((m) => entry(m.id)) });

    await h.capture(un.map((m) => m.id));

    expect(h.readCalls).toHaveLength(1);
    expect(h.entryReads).toEqual([1]);
  });

  it('la loi est interrogée pour les CANDIDATS, jamais pour ce qu’un filtre sans lecture a déjà écarté', async () => {
    const messages = [...flames(3), message({ id: OWN, senderId: ACTOR, effectFlags: EPHEMERAL, ephemeralDuration: 60 }), message({ id: PLAIN })];
    const h = harness({ messages, entries: messages.map((m) => entry(m.id)) });

    await h.capture(messages.map((m) => m.id));

    // `OWN` (le message de l'acteur) et `PLAIN` (un contenu ordinaire) sont
    // écartés sans aucune lecture : ils n'entrent pas dans la borne du `in`.
    expect(h.readCalls).toHaveLength(1);
    expect((h.readCalls[0] as { messages: readonly { id: string }[] }).messages.map((m) => m.id)).toEqual(
      flames(3).map((m) => m.id),
    );
    expect(h.entryReads).toEqual([3]);
  });
});

/**
 * #23409, APRÈS DEUX PASSAGES D'AUDIT — ce que la preuve GROUPÉE doit à l'échec.
 *
 * Trois verdicts se sont succédé, et les deux premiers étaient faux parce
 * qu'ils s'arrêtaient à la couche d'ENVOI :
 *
 * 1. « la perte est MOINDRE en espérance (~150p contre ~200p) » — FAUX. Le
 *    compte de lectures est le MÊME des deux côtés, donc l'espérance est
 *    IDENTIQUE : 50·q dans les deux régimes. Seule la variance augmente.
 * 2. « aucun client ne rattrape, donc j'ajoute un réessai serveur » — FAUX
 *    aussi, et c'est le second audit qui l'a mesuré. Il est vrai qu'iOS ne se
 *    replie sur REST que dans son `catch` et Android seulement sur un échec —
 *    mais `sendContentCapture` n'a qu'UN appelant de production, et c'est une
 *    FILE dont la règle (`ContentCaptureDispatchOutcome.of`, miroir exact entre
 *    Swift et Kotlin) rejoue un SUCCÈS dont la liste est incomplète, deux fois
 *    (`unnoticedRetries`), avec recul exponentiel, en survivant au relancement.
 *    Son doc-comment nomme le cas : « un message JUGÉ mais non annoncé ».
 * 3. Donc **pas de réessai serveur** : il était immédiat, sans recul, donc son
 *    « 50·q² » supposait une indépendance que l'absence de délai rend fausse
 *    (P(2e | 1er) proche de 1 pour les pannes qui comptent), et il doublait les
 *    lectures du chemin d'échec pour rien. La file cliente fait mieux.
 *
 * Ce que le SERVEUR garantit, et que ces témoins gardent : une tentative, un
 * refus fail-closed, aucun avis écrit — et un défaut du CODE qui remonte au
 * lieu de se déguiser en « rien à annoncer ».
 */
describe('recordContentCapture — la preuve groupée et l’échec (#23409, après audit)', () => {
  it('une preuve qui lève est tentée UNE fois : le serveur ne réessaie pas, la file cliente le fait', async () => {
    const h = harness({
      mayRead: () => {
        throw new Error('mongo down');
      },
    });

    expect(await h.capture([TIMED, AFTER_READ])).toEqual({ kind: 'recorded', noticedMessageIds: [] });
    expect(h.created).toHaveLength(0);
    // `readCalls` compte les TENTATIVES de relevé, une par `readEvidenceOnce`.
    // Un compteur par MESSAGE ne dirait pas la même chose dès qu'une
    // déclaration en porte plus d'un — c'est ce que les deux témoins du
    // réessai retiré confondaient, et ils ne tenaient que parce qu'ils
    // déclaraient un seul message.
    expect(h.readCalls).toHaveLength(1);
  });

  /**
   * LE TÉMOIN QUI AURAIT ATTRAPÉ LE DÉFAUT DE CE LOT.
   *
   * Deux doubles de test restés au contrat unitaire rendaient `readable.has is
   * not a function` ; le `catch` l'avalait, la preuve sortait vide, et les DEUX
   * transports rendaient un ack VERT à zéro avis. Quatre témoins de bout en
   * bout sont tombés — mais seulement parce qu'ils assertaient la LISTE. Rien
   * n'interdisait à un défaut du langage de se présenter comme « rien à
   * annoncer », le pire déguisement possible sur ce chemin.
   */
  it('un défaut du CODE remonte au lieu de se déguiser en « rien à annoncer »', async () => {
    const h = harness({
      mayRead: () => {
        throw new TypeError('readable.has is not a function');
      },
    });

    await expect(h.capture([TIMED])).rejects.toThrow(TypeError);
    expect(h.created).toHaveLength(0);
  });

  // Le nom dit `SyntaxError` parce que c'est ce que ce témoin EXERCE : il ne
  // prouve ni que `ReferenceError` remonte, ni que `RangeError` est absorbé.
  it('un `SyntaxError` reste absorbé : la garde ne nomme que les défauts du CODE', async () => {
    // `SyntaxError` est canoniquement celle de `JSON.parse`, donc celle de la
    // DONNÉE : la nommer inverserait l'intention de la garde.
    const h = harness({
      mayRead: () => {
        throw new SyntaxError('Unexpected token < in JSON at position 0');
      },
    });

    expect(await h.capture([TIMED])).toEqual({ kind: 'recorded', noticedMessageIds: [] });
    expect(h.created).toHaveLength(0);
  });
});
