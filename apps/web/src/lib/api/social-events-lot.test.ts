import { describe, expect, test } from 'bun:test';

import type { ApiResult, Credential, HttpRequest, HttpTransport } from './http';
import { createSocialEventsRecorder, type SocialEvent } from './social-events';
import type { SocialEventsContext } from './social-events-context';
import { LOT_BYTES, bytesOf, cutLot } from './social-events-lot';
import { createSocialEventsV2Recorder } from './social-events-v2';
import type { SocialEventV2Input } from './social-events-v2-types';

/**
 * **UN SEUL LOT D'ÉVÉNEMENTS D'AUDIENCE PAR FENÊTRE** (#26654) — une visite du fil envoyait trois `POST /social/events` :
 * le comptage, ses `open` à part, et le catalogue v2 dans sa propre file. Dès que la passerelle a dit qu'elle lit
 * événement par événement (`data.accepts`), tout voyage ensemble, borné en nombre et en octets.
 */

const ACCOUNT = { kind: 'registered', token: 'jwt' } as unknown as Credential;
const ACCEPTS = ['view', 'open', 'impression', 'dwell', 'interaction', 'negative', 'visibility', 'scroll', 'playback'];
const accepted: ApiResult<unknown> = { ok: true, data: { recorded: 1, rejected: 0, accepts: ACCEPTS } };

type Body = { readonly events: readonly { readonly type: string; readonly eventId?: string; readonly postId?: string }[] };

function page({ credential = ACCOUNT, answer = () => accepted }: { readonly credential?: Credential | null; readonly answer?: (body: Body, attempt: number) => ApiResult<unknown> } = {}) {
  const posts: { readonly body: Body; readonly keepalive: boolean }[] = [];
  const timers: { readonly run: () => void; readonly delayMs: number }[] = [];
  const transport = {
    request: async (request: HttpRequest) => {
      const body = request.body as Body;
      posts.push({ body, keepalive: request.keepalive === true });
      return answer(body, posts.length);
    },
  } as unknown as HttpTransport;
  let minted = 0;
  const shared = {
    transport,
    credential: () => credential,
    visitorKey: () => 'visitor_abc',
    schedule: (run: () => void, delayMs: number) => void timers.push({ run, delayMs }),
    stamp: () => ({ eventId: `event-${(minted += 1)}`, occurredAt: '2026-12-27T10:00:00.000Z' }),
    context: () => ({ appSessionId: 'session' }) as unknown as SocialEventsContext,
  };
  const later = createSocialEventsV2Recorder({ ...shared, now: () => 0, random: () => 0, countingFirst: () => counting.flush() });
  const counting = createSocialEventsRecorder({ ...shared, companion: later });
  return { posts, timers, counting, later, typesOf: () => posts.map(({ body }) => body.events.map(({ type }) => type)) };
}

const impression = (postId = 'p1'): SocialEvent => ({ type: 'impression', postId, source: 'feed' });
const open = (postId = 'p1'): SocialEvent => ({ type: 'open', postId });
const view = (postId = 'p1'): SocialEvent => ({ type: 'view', postId });
const gesture = (id = 'p1'): SocialEventV2Input => ({ type: 'interaction', action: 'tap', target: { kind: 'post', id } }) as unknown as SocialEventV2Input;

const visit = (one: ReturnType<typeof page>, postId: string) => {
  one.counting.record(impression(postId));
  one.counting.record(open(postId));
  one.later.record(gesture(postId));
};

describe('une visite du fil', () => {
  test('avant toute annonce de la passerelle : le découpage d’hier, trois requêtes', async () => {
    const one = page();
    visit(one, 'p1');
    await one.counting.flush();
    await one.later.flush();
    expect(one.typesOf()).toEqual([['impression'], ['open'], ['interaction']]);
  });

  test('après l’annonce : une requête, tout dedans, chaque événement avec son identifiant', async () => {
    const one = page();
    visit(one, 'p1');
    await one.counting.flush();
    await one.later.flush();
    one.posts.length = 0;

    visit(one, 'p2');
    await one.counting.flush();
    await one.later.flush();
    expect(one.typesOf()).toEqual([['impression', 'open', 'interaction']]);
    expect(one.posts[0]?.body.events.every(({ eventId }) => typeof eventId === 'string')).toBe(true);
    expect(one.counting.pending() + one.later.pending()).toBe(0);
  });

  test('la fenêtre du catalogue v2 emporte aussi le comptage qui attend', async () => {
    const one = page();
    visit(one, 'p1');
    await one.counting.flush();
    await one.later.flush();
    one.posts.length = 0;

    visit(one, 'p2');
    await one.later.flush();
    expect(one.posts).toHaveLength(1);
  });

  test('un visiteur : une requête aussi, sous sa clé', async () => {
    const one = page({ credential: null });
    one.counting.record(view());
    await one.counting.flush();
    one.posts.length = 0;
    one.counting.record(view('p2'));
    one.counting.record(impression('p2'));
    one.counting.record(open('p2'));
    await one.counting.flush();
    expect(one.typesOf()).toEqual([['view', 'impression', 'open']]);
  });
});

describe('ce qu’un lot commun ne perd pas', () => {
  test('une passerelle revenue en arrière (400) : le comptage repart découpé dans la foulée, jamais avalé par le sommeil du catalogue v2', async () => {
    let old = false;
    const one = page({ answer: (body) => (old && body.events.some(({ type }) => type === 'interaction' || type === 'open') ? { ok: false, status: 400, error: 'refus' } : accepted) });
    one.counting.record(impression('p0'));
    await one.counting.flush();
    old = true;
    one.posts.length = 0;

    visit(one, 'p1');
    await one.counting.flush();
    expect(one.typesOf()).toEqual([['impression', 'open', 'interaction'], ['impression'], ['open']]);
    one.posts.length = 0;
    visit(one, 'p2');
    await one.counting.flush();
    expect(one.typesOf()).toEqual([['impression'], ['open']]);
  });

  test('une panne garde les deux files, et le renvoi porte les mêmes identifiants', async () => {
    let down = false;
    const one = page({ answer: () => (down ? { ok: false, status: 503, error: 'down' } : accepted) });
    one.counting.record(impression('p0'));
    await one.counting.flush();
    down = true;
    visit(one, 'p1');
    await one.counting.flush();
    const lost = one.posts.at(-1)?.body.events.map(({ eventId }) => eventId);
    expect(one.later.pending()).toBe(1);
    down = false;
    await one.counting.flush();
    expect(one.posts.at(-1)?.body.events.map(({ eventId }) => eventId)).toEqual(lost ?? []);
    expect(one.counting.pending() + one.later.pending()).toBe(0);
  });

  test('ce qui attend se garde à la sortie, catalogue v2 compris ; ce qui est en vol, non', async () => {
    const one = page();
    one.later.record(gesture('p1'));
    expect(one.later.snapshot()).toHaveLength(1);
    const sending = one.later.flush();
    expect(one.later.snapshot()).toHaveLength(0);
    await sending;
    one.later.restore([{ type: 'interaction', action: 'tap', target: { kind: 'post', id: 'p9' }, eventId: 'gardé' } as unknown as SocialEventV2Input]);
    await one.later.flush();
    expect(one.posts.at(-1)?.body.events[0]?.eventId).toBe('gardé');
  });
});

describe('un lot reste sous le quota `keepalive` du navigateur', () => {
  const heavy = (id: string): SocialEventV2Input => ({ ...gesture(id), note: 'é'.repeat(900) }) as unknown as SocialEventV2Input;

  test('le lot commun est borné en octets ; le reste part dans une autre requête', async () => {
    const one = page();
    one.counting.record(impression('p0'));
    await one.counting.flush();
    one.posts.length = 0;
    for (let index = 0; index < 45; index += 1) one.later.record(heavy(`p${index}`));
    one.counting.record(impression('p1'));
    await one.counting.flush();
    await one.later.flush();
    expect(one.posts.length).toBeGreaterThan(1);
    expect(one.posts.every(({ body }) => bytesOf(body) < 64 * 1024)).toBe(true);
    expect(one.posts.flatMap(({ body }) => body.events)).toHaveLength(46);
  });

  test('la coupe compte des octets, pas des caractères, et rend toujours au moins un événement', () => {
    expect(cutLot(['é'.repeat(10), 'é'.repeat(10)], { events: 10, bytes: 30 })).toHaveLength(1);
    expect(cutLot(['é'.repeat(100)], { events: 10, bytes: 30 })).toHaveLength(1);
    expect(cutLot(['a', 'b', 'c'], { events: 2, bytes: LOT_BYTES })).toEqual(['a', 'b']);
  });
});

describe('la cadence', () => {
  test('une vue part en quelques secondes, story comprise ; ce qui ne fait que compter attend la fenêtre', () => {
    const one = page();
    one.counting.record(impression());
    one.counting.record({ type: 'view', postId: 's1', surface: 'story' } as SocialEvent);
    expect(one.timers.map(({ delayMs }) => delayMs)).toEqual([10_000, 4_000]);
  });

  test('l’échéance rapprochée emporte tout : l’ancien minuteur ne renvoie rien', async () => {
    const one = page();
    one.counting.record(impression());
    one.counting.record({ type: 'view', postId: 's1', surface: 'story' } as SocialEvent);
    one.timers[1]?.run();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(one.typesOf()).toEqual([['impression', 'view']]);
    one.counting.record(impression('p2'));
    one.timers[0]?.run();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(one.posts).toHaveLength(1);
  });

  test('dix stories de deux secondes : une requête par fenêtre, jamais une par story', async () => {
    const one = page();
    one.counting.record(impression('p0'));
    await one.counting.flush();
    one.posts.length = 0;
    const first = one.timers.length;
    const sent = new Set<number>();
    const firedAt = new Map<number, number>();
    const elapse = async (now: number): Promise<void> => {
      for (const [index, { delayMs, run }] of one.timers.entries()) {
        if (index < first || sent.has(index)) continue;
        if (!firedAt.has(index)) firedAt.set(index, now - 2_000 + delayMs);
        if ((firedAt.get(index) ?? 0) > now) continue;
        sent.add(index);
        run();
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    };
    for (let index = 0; index < 10; index += 1) {
      one.counting.record({ type: 'impression', postId: `s${index}`, source: 'story', surface: 'story' } as SocialEvent);
      one.counting.record({ type: 'view', postId: `s${index}`, surface: 'story' } as SocialEvent);
      one.later.record(gesture(`s${index}`));
      await elapse((index + 1) * 2_000);
    }
    await elapse(60_000);
    expect(one.posts.length).toBeLessThanOrEqual(6);
    expect(one.posts.flatMap(({ body }) => body.events).filter(({ type }) => type === 'view')).toHaveLength(10);
  });
});
