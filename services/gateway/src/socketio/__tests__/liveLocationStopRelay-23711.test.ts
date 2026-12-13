/**
 * #23711 — LE CANAL D'ARRÊT DES PARTAGES DE POSITION, unité par unité.
 *
 * La suite inter-nœuds (`LocationHandler.stopAcrossNodes-23711`) prouve ce que
 * l'arrêt FAIT. Celle-ci prouve les quatre propriétés du canal lui-même, dont
 * trois ne sont observables nulle part ailleurs : le refus d'un ordre
 * malformé, le silence d'un canal absent, et le verrou qui empêche un ordre
 * d'engendrer un ordre.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import {
  LIVE_LOCATION_STOP_RELAY,
  applyLiveLocationStopOrder,
  listenLiveLocationStopOrders,
  liveLocationInterServerOf,
  relayLiveLocationStop,
  type LiveLocationInterServer,
  type LiveLocationStopTarget,
} from '../liveLocationStopRelay';

const makeTarget = () => {
  const calls: Array<{ effect: string; args: readonly unknown[] }> = [];
  const target: LiveLocationStopTarget = {
    closeSilently: (...args) => calls.push({ effect: 'closeSilently', args }),
    expireMember: (...args) => calls.push({ effect: 'expireMember', args }),
    expireConversation: (...args) => calls.push({ effect: 'expireConversation', args }),
    // #23722 — la QUATRIÈME forme. Elle s'enregistre comme les trois autres :
    // ce double OBSERVE, il ne décide de rien, donc l'élargir ne retire à cette
    // suite aucune des propriétés qu'elle mesure (#22029).
    cutPairLocally: (...args) => calls.push({ effect: 'cutPairLocally', args }),
  };
  return { target, calls };
};

const makeInterServer = () => {
  const sent: Array<{ event: string; payload: unknown }> = [];
  const listeners = new Map<string, Array<(payload: unknown) => void>>();
  const interServer: LiveLocationInterServer = {
    serverSideEmit: (event, payload) => sent.push({ event, payload }),
    on: (event, listener) => listeners.set(event, [...(listeners.get(event) ?? []), listener]),
    off: (event, listener) => listeners.set(event, (listeners.get(event) ?? []).filter(l => l !== listener)),
  };
  return { interServer, sent, listeners };
};

describe('#23711 — les trois formes de l’ordre', () => {
  it.each([
    [{ kind: 'stopped', conversationId: 'c', userId: 'u' }, 'closeSilently', ['c', 'u']],
    [{ kind: 'expire-member', conversationId: 'c', userId: 'u' }, 'expireMember', ['c', 'u']],
    [{ kind: 'expire-conversation', conversationId: 'c' }, 'expireConversation', ['c']],
  ])('%j appelle le seul effet qui lui correspond', (payload, effect, args) => {
    const { target, calls } = makeTarget();
    applyLiveLocationStopOrder(target, payload);
    expect(calls).toEqual([{ effect, args }]);
  });

  it.each([
    ['la clé de discrimination manque', { conversationId: 'c', userId: 'u' }],
    ['la forme est inconnue', { kind: 'expire-everything', conversationId: 'c' }],
    ['le compte manque là où il est exigé', { kind: 'stopped', conversationId: 'c' }],
    ['un identifiant est vide', { kind: 'stopped', conversationId: 'c', userId: '' }],
    ['un identifiant n’est pas une chaîne', { kind: 'stopped', conversationId: 'c', userId: 42 }],
    ['un identifiant déborde', { kind: 'stopped', conversationId: 'c', userId: 'u'.repeat(256) }],
    ['la charge n’est pas un objet', 'stop'],
    ['la charge est nulle', null],
    ['un compte est servi là où le fil suffit', { kind: 'expire-conversation' }],
  ])('un ordre JETÉ n’éteint rien — %s', (_raison, payload) => {
    const { target, calls } = makeTarget();
    applyLiveLocationStopOrder(target, payload);
    expect(calls).toEqual([]);
  });

  it('les identifiants sont OPAQUES : un fil qui n’est pas un ObjectId passe', () => {
    const { target, calls } = makeTarget();
    applyLiveLocationStopOrder(target, { kind: 'stopped', conversationId: 'meeshy', userId: '68f1b2c3d4e5f60718293a4b' });
    expect(calls).toEqual([{ effect: 'closeSilently', args: ['meeshy', '68f1b2c3d4e5f60718293a4b'] }]);
  });
});

describe('#23711 — un ordre n’engendre pas un ordre', () => {
  it('un relais émis PENDANT l’application d’un ordre est TU', () => {
    const { interServer, sent } = makeInterServer();
    // L'effet fautif : un relais placé DANS l'effet au lieu d'au-DESSUS.
    const target: LiveLocationStopTarget = {
      closeSilently: (conversationId, userId) =>
        relayLiveLocationStop(interServer, { kind: 'stopped', conversationId, userId }, () => undefined),
      expireMember: () => undefined,
      expireConversation: () => undefined,
      // #23722 — inerte ici : ces témoins éprouvent le VERROU par `closeSilently`.
      cutPairLocally: () => undefined,
    };

    applyLiveLocationStopOrder(target, { kind: 'stopped', conversationId: 'c', userId: 'u' });

    // Sans ce verrou, deux nœuds se renvoient la balle SANS BORNE — et une
    // boucle synchrone ne rougit pas, elle PEND.
    expect(sent).toEqual([]);
  });

  it('et le verrou se relève : le relais SUIVANT part', () => {
    const { interServer, sent } = makeInterServer();
    const { target } = makeTarget();
    applyLiveLocationStopOrder(target, { kind: 'stopped', conversationId: 'c', userId: 'u' });

    relayLiveLocationStop(interServer, { kind: 'expire-conversation', conversationId: 'c' }, () => undefined);

    expect(sent).toEqual([{ event: LIVE_LOCATION_STOP_RELAY, payload: { kind: 'expire-conversation', conversationId: 'c' } }]);
  });

  it('le verrou se relève même quand l’effet JETTE', () => {
    const { interServer, sent } = makeInterServer();
    const qui_jette: LiveLocationStopTarget = {
      closeSilently: () => { throw new Error('registre indisponible'); },
      expireMember: () => undefined,
      expireConversation: () => undefined,
      // #23722 — inerte ici : ces témoins éprouvent le VERROU par `closeSilently`.
      cutPairLocally: () => undefined,
    };

    expect(() => applyLiveLocationStopOrder(qui_jette, { kind: 'stopped', conversationId: 'c', userId: 'u' })).toThrow('registre indisponible');

    relayLiveLocationStop(interServer, { kind: 'expire-conversation', conversationId: 'c' }, () => undefined);
    expect(sent).toHaveLength(1);
  });
});

describe('#23711 — un canal absent est MUET, jamais une panne', () => {
  it('sans canal, rien n’est émis et rien ne jette', () => {
    expect(() => relayLiveLocationStop(null, { kind: 'expire-conversation', conversationId: 'c' }, () => {
      throw new Error('aucune erreur ne devait remonter');
    })).not.toThrow();
  });

  it('sans canal, l’écoute rend un retrait INERTE plutôt que `undefined`', () => {
    const off = listenLiveLocationStopOrders(null, makeTarget().target, () => undefined);
    expect(typeof off).toBe('function');
    expect(() => off()).not.toThrow();
  });

  it('une émission qui JETTE est remontée à l’appelant, pas avalée', () => {
    const boom = new Error('adaptateur fermé');
    const errors: unknown[] = [];
    relayLiveLocationStop(
      { serverSideEmit: () => { throw boom; }, on: () => undefined, off: () => undefined },
      { kind: 'expire-conversation', conversationId: 'c' },
      error => errors.push(error),
    );
    expect(errors).toEqual([boom]);
  });

  it('une écoute dont l’application JETTE journalise au lieu de casser le canal', () => {
    const { interServer, listeners } = makeInterServer();
    const errors: unknown[] = [];
    const boom = new Error('registre indisponible');
    listenLiveLocationStopOrders(
      interServer,
      { closeSilently: () => { throw boom; }, expireMember: () => undefined, expireConversation: () => undefined },
      error => errors.push(error),
    );

    const [listener] = listeners.get(LIVE_LOCATION_STOP_RELAY) ?? [];
    expect(() => listener({ kind: 'stopped', conversationId: 'c', userId: 'u' })).not.toThrow();
    expect(errors).toEqual([boom]);
  });

  it('le retrait rendu par l’écoute la retire vraiment', () => {
    const { interServer, listeners } = makeInterServer();
    const off = listenLiveLocationStopOrders(interServer, makeTarget().target, () => undefined);
    expect(listeners.get(LIVE_LOCATION_STOP_RELAY)).toHaveLength(1);
    off();
    expect(listeners.get(LIVE_LOCATION_STOP_RELAY)).toHaveLength(0);
  });
});

describe('#23711 — le canal se décide par le FAIT, pas par la surface', () => {
  const surface = { serverSideEmit: jest.fn(), on: jest.fn(), off: jest.fn() };

  it('un serveur SANS adaptateur de grappe n’a pas de canal, sa surface le porte pourtant', () => {
    // `InMemoryAdapter.serverSideEmit` se contente d'un `console.warn` : une
    // détection par la surface ferait écrire cette ligne à chaque arrêt sur le
    // déploiement d'aujourd'hui, qui est mono-nœud.
    expect(liveLocationInterServerOf(surface, () => false)).toBeNull();
  });

  it('un serveur AVEC adaptateur de grappe est le canal', () => {
    expect(liveLocationInterServerOf(surface, () => true)).toBe(surface);
  });

  it.each([
    ['serverSideEmit', { on: jest.fn(), off: jest.fn() }],
    ['on', { serverSideEmit: jest.fn(), off: jest.fn() }],
    ['off', { serverSideEmit: jest.fn(), on: jest.fn() }],
  ])('un double qui n’offre pas `%s` n’est pas un canal — pas un canal à moitié', (_nom, partiel) => {
    expect(liveLocationInterServerOf(partiel, () => true)).toBeNull();
  });
});
