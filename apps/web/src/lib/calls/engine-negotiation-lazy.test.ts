import { describe, expect, test } from 'bun:test';

import { lazyNegotiation } from './engine-defaults';
import type { OutgoingSignal, SignalDelivery } from './peer-link';

type NegotiationModule = Awaited<ReturnType<NonNullable<Parameters<typeof lazyNegotiation>[0]>>>;

const negotiationModule = (shape: (sdp: string) => string, primed: string[] = []): NegotiationModule => ({
  shapeSentSdp: shape,
  videoCodecProbe: { prime: () => void primed.push('prime'), current: () => new Set(['vp9'] as const) },
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

/** Un chargement tenu à la main : le témoin décide quand le chunk arrive, ou s'il manque. */
const heldLoad = () => {
  const pending: Array<{ readonly resolve: () => void; readonly reject: () => void }> = [];
  const load = () =>
    new Promise<NegotiationModule>((resolve, reject) =>
      pending.push({ resolve: () => resolve(negotiationModule((sdp) => `${sdp}+reglee`)), reject: () => reject(new Error('chunk absent')) }),
    );
  return { load, pending };
};

const wire = () => {
  const sent: OutgoingSignal[] = [];
  const send = (signal: OutgoingSignal): Promise<SignalDelivery> => {
    sent.push(signal);
    return Promise.resolve('acked');
  };
  return { sent, send };
};

const offer = (sdp = 'v=0'): OutgoingSignal => ({ type: 'offer', sdp, negotiationId: 1 });
const candidate: OutgoingSignal = { type: 'ice-candidate', candidate: 'c', negotiationId: 1 };
const sdpOf = (signal: OutgoingSignal | undefined) => (signal !== undefined && signal.type !== 'ice-candidate' ? signal.sdp : null);

describe('lazyNegotiation — codecs et descriptions envoyées, chargé à la demande (#26280)', () => {
  test('une description envoyée avant le chargement attend, puis part réglée et rend le verdict de sa livraison', async () => {
    const { load, pending } = heldLoad();
    const { sent, send } = wire();
    const delivery = lazyNegotiation(load).shaped(send)(offer());
    await settle();
    expect(sent).toEqual([]);
    pending[0]?.resolve();
    expect(await delivery).toBe('acked');
    expect(sent.map(sdpOf)).toEqual(['v=0+reglee']);
  });

  test('un candidat ICE sans description en attente n attend jamais le chunk', () => {
    const { load } = heldLoad();
    const { sent, send } = wire();
    void lazyNegotiation(load).shaped(send)(candidate);
    expect(sent).toEqual([candidate]);
  });

  test('un candidat ne double jamais la description qui attend le chunk : le pair reçoit l offre AVANT ses candidats', async () => {
    const { load, pending } = heldLoad();
    const { sent, send } = wire();
    const shaped = lazyNegotiation(load).shaped(send);
    const delivery = shaped(offer());
    void shaped(candidate);
    await settle();
    expect(sent).toEqual([]);
    pending[0]?.resolve();
    await delivery;
    await settle();
    expect(sent.map((signal) => signal.type)).toEqual(['offer', 'ice-candidate']);
  });

  test('chunk absent, l ordre tient aussi : l offre telle quelle, puis ses candidats', async () => {
    const { load, pending } = heldLoad();
    const { sent, send } = wire();
    const shaped = lazyNegotiation(load).shaped(send);
    const delivery = shaped(offer());
    void shaped(candidate);
    pending[0]?.reject();
    await delivery;
    await settle();
    expect(sent.map((signal) => signal.type)).toEqual(['offer', 'ice-candidate']);
  });

  test('une description partie telle quelle (chunk absent) est renvoyée telle quelle, même le chunk arrivé', async () => {
    const { load, pending } = heldLoad();
    const { sent, send } = wire();
    const shaped = lazyNegotiation(load).shaped(send);
    const signal = offer();
    const first = shaped(signal);
    pending[0]?.reject();
    await first;
    const resend = shaped(signal);
    pending[1]?.resolve();
    await resend;
    expect(sent.map(sdpOf)).toEqual(['v=0', 'v=0']);
  });

  test('une fois chargé, la description part tout de suite, réglée', async () => {
    const { load, pending } = heldLoad();
    const { sent, send } = wire();
    const shaped = lazyNegotiation(load).shaped(send);
    pending[0]?.resolve();
    await settle();
    void shaped(offer());
    expect(sent.map(sdpOf)).toEqual(['v=0+reglee']);
  });

  test('un renvoi de la même description repart à l identique — le pair reconnaît son offre', async () => {
    let turn = 0;
    const { sent, send } = wire();
    const shaped = lazyNegotiation(() => Promise.resolve(negotiationModule((sdp) => `${sdp}#${(turn += 1)}`))).shaped(send);
    await settle();
    const signal = offer();
    await shaped(signal);
    await shaped(signal);
    expect(sent.map(sdpOf)).toEqual(['v=0#1', 'v=0#1']);
  });

  test('un chunk qui ne charge pas ne laisse rien pendu : la description part telle quelle, et la suivante retente', async () => {
    const { load, pending } = heldLoad();
    const { sent, send } = wire();
    const shaped = lazyNegotiation(load).shaped(send);
    const first = shaped(offer());
    pending[0]?.reject();
    expect(await first).toBe('acked');
    expect(sent.map(sdpOf)).toEqual(['v=0']);
    const second = shaped(offer('v=1'));
    expect(pending).toHaveLength(2);
    pending[1]?.resolve();
    await second;
    expect(sent.map(sdpOf)).toEqual(['v=0', 'v=1+reglee']);
  });

  test('la sonde des codecs ne s attend jamais : inconnue avant le chunk, lancée à son arrivée', async () => {
    const primed: string[] = [];
    let arrive: () => void = () => undefined;
    const negotiation = lazyNegotiation(() => new Promise<NegotiationModule>((resolve) => (arrive = () => resolve(negotiationModule((sdp) => sdp, primed)))));
    expect(negotiation.videoCodecEfficiency()).toBeNull();
    arrive();
    await settle();
    expect(primed).toEqual(['prime']);
    expect(negotiation.videoCodecEfficiency()).toEqual(new Set(['vp9']));
  });
});
