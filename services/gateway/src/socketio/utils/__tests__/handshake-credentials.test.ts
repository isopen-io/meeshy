/**
 * Les créances d'une socket ne survivent pas à son authentification (#23701).
 *
 * Le témoin central ne regarde pas `socket.handshake` : il regarde ce que
 * **l'adaptateur PUBLIE**. `@socket.io/redis-adapter` répond à `FETCH_SOCKETS`
 * en sérialisant le `handshake` complet moins le seul `sessionStore`, et c'est
 * cette charge — pas l'objet en mémoire — qui voyage en clair sur le canal
 * pub/sub Redis. Un témoin posé sur l'objet attesterait d'une propriété dont
 * personne ne dépend ; celui-ci reproduit la ligne de l'adaptateur
 * (son `dist/index.js`, mesuré dans la version installée) et cherche les
 * créances dans le JSON qui en sort.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readClientCapabilities } from '@meeshy/shared/utils/client-capabilities';
import { readClientSessionAuth } from '@meeshy/shared/utils/client-session';
import { attestedSocketAddress } from '../attested-address';
import { scrubHandshakeCredentials } from '../handshake-credentials';

const JWT = 'eyJhbGciOiJIUzI1NiJ9.CREANCE-JWT.signature';
const SESSION = 'sess_CREANCE-DE-SESSION';
const COOKIE = 'meeshy_session=CREANCE-EN-BISCUIT; other=1';

/** Les créances, par leur VALEUR : c'est elle qu'on cherche dans la charge publiée. */
const CREANCES = [JWT, SESSION, COOKIE, 'CREANCE-EN-REQUETE'] as const;

type Handshake = {
  auth: Record<string, unknown>;
  headers: Record<string, string | string[] | undefined>;
  query: Record<string, string | string[] | undefined>;
  address: string;
  time: string;
  issued: number;
  url: string;
  xdomain: boolean;
  secure: boolean;
};

const handshakeWithCredentials = (headers?: Record<string, string | string[] | undefined>): Handshake => ({
  auth: {
    token: JWT,
    authToken: JWT,
    sessionToken: SESSION,
    client: { appVersion: '2.0.3', platform: 'ios', deviceName: 'iPhone' },
    capabilities: ['call-live-frame-group'],
  },
  headers: headers ?? {
    authorization: `Bearer ${JWT}`,
    'x-session-token': SESSION,
    cookie: COOKIE,
    'x-forwarded-for': '203.0.113.7, 10.0.0.1',
    'user-agent': 'Meeshy/2.0.3',
  },
  query: { EIO: '4', transport: 'websocket', token: 'CREANCE-EN-REQUETE' },
  address: '172.18.0.4',
  time: 'Sat Dec 13 2026',
  issued: 1_765_000_000_000,
  url: '/socket.io/?EIO=4',
  xdomain: false,
  secure: true,
});

/**
 * La ligne de l'adaptateur, recopiée : `handshake` entier moins `sessionStore`,
 * plus l'id, les rooms et `socket.data`. C'est l'objet remis à `JSON.stringify`
 * par le canal pub/sub.
 */
const publishedByTheAdapter = (handshake: Handshake): string => {
  const { sessionStore: _ignored, ...published } = handshake as Handshake & { sessionStore?: unknown };
  return JSON.stringify({ id: 'socket-1', handshake: published, rooms: ['conversation:a'], data: {} });
};

describe('les créances d’une socket ne survivent pas à son authentification (#23701)', () => {
  it('AUCUNE créance ne subsiste dans ce que l’adaptateur publie', () => {
    const socket = { handshake: handshakeWithCredentials() };

    scrubHandshakeCredentials(socket);

    const published = publishedByTheAdapter(socket.handshake);
    for (const creance of CREANCES) {
      expect(published).not.toContain(creance);
    }
  });

  it('avant le retrait, la charge publiée LES PORTE — sans quoi le témoin ci-dessus ne prouverait rien', () => {
    const published = publishedByTheAdapter(handshakeWithCredentials());

    for (const creance of CREANCES) {
      expect(published).toContain(creance);
    }
  });

  it('les capacités survivent : `callRoomRecipients` les lit sur une socket DISTANTE', () => {
    const socket = { handshake: handshakeWithCredentials() };

    scrubHandshakeCredentials(socket);

    expect(readClientCapabilities(socket.handshake.auth)).toEqual(new Set(['call-live-frame-group']));
  });

  it('l’adresse attestée survit : l’authentification MANUELLE la lit APRÈS le retrait', () => {
    const socket = { handshake: handshakeWithCredentials() };

    scrubHandshakeCredentials(socket);

    expect(attestedSocketAddress(socket.handshake, () => true)).toBe('203.0.113.7');
  });

  it('le relevé de session n’est plus lisible APRÈS le retrait — il est lu PENDANT l’authentification', () => {
    const avant = handshakeWithCredentials();
    expect(readClientSessionAuth(avant.auth).platform).toBe('ios');
  });

  it('les en-têtes de la REQUÊTE HTTP ne sont pas mutés — le handshake en partage la référence', () => {
    const shared: Record<string, string | string[] | undefined> = {
      authorization: `Bearer ${JWT}`,
      'x-forwarded-for': '203.0.113.7',
    };
    const socket = { handshake: handshakeWithCredentials(shared) };

    scrubHandshakeCredentials(socket);

    expect(shared.authorization).toBe(`Bearer ${JWT}`);
    expect(socket.handshake.headers.authorization).toBeUndefined();
  });

  it('le retrait est IDEMPOTENT : une seconde authentification sur la même socket ne perd rien de plus', () => {
    const socket = { handshake: handshakeWithCredentials() };

    scrubHandshakeCredentials(socket);
    const apresUn = JSON.stringify(socket.handshake);
    scrubHandshakeCredentials(socket);

    expect(JSON.stringify(socket.handshake)).toBe(apresUn);
  });
});

describe('le retrait est TOTAL — il ne jette jamais (#23701)', () => {
  /**
   * Son unique appelant est le `finally` de `handleTokenAuthentication`, lancé
   * sans `await` ni `.catch` : un throw y serait un rejet sans écouteur, donc
   * la fin du processus (leçon 230). Les formes ci-dessous sont celles que le
   * dépôt produit vraiment — `handshake.auth` vient de la charge CONNECT, donc
   * il est nullish quand le client n'annonce rien.
   */
  const FORMES_RENCONTREES = [
    ['un handshake sans aucun champ', {}],
    ['`auth` nullish, comme un client qui n’annonce rien', { auth: undefined, headers: {}, query: {} }],
    ['`auth` null', { auth: null, headers: {}, query: {} }],
    ['`headers` et `query` absents, comme les doubles de suite', { auth: { token: 'x' } }],
  ] as const;

  it.each(FORMES_RENCONTREES)('ne jette pas sur %s', (_nom, handshake) => {
    const socket = { handshake: { ...handshake } };

    expect(() => scrubHandshakeCredentials(socket)).not.toThrow();
  });

  it('un champ qui n’est pas un objet est laissé TEL QUEL, jamais remplacé', () => {
    const socket = { handshake: { auth: undefined, headers: null, query: {} } };

    scrubHandshakeCredentials(socket);

    expect(socket.handshake.auth).toBeUndefined();
    expect(socket.handshake.headers).toBeNull();
  });

  it('retire quand même la créance quand les champs VOISINS sont absents', () => {
    const socket = { handshake: { auth: { token: 'CREANCE-SEULE' } } };

    scrubHandshakeCredentials(socket);

    expect(JSON.stringify(socket.handshake)).not.toContain('CREANCE-SEULE');
  });
});
