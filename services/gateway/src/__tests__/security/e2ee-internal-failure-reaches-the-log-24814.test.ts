/**
 * Une panne interne des routes E2EE ATTEINT le journal (#24814).
 *
 * Les trois routes du chiffrement de bout en bout partagent la même garde,
 * `sendRefusal(reply, error)`, qui distingue un refus TYPÉ d'une panne interne.
 * Leur réponse est juste : un libellé fixe sous le 500, aucune fuite (#24770).
 *
 * Leur JOURNAL, lui, ne disait rien. Les trois écrivaient
 * `logger.error('…', { error })` sur un `enhancedLogger.child(…)`, dont la
 * signature est `error(message, error?: Error | unknown, context?)` : l'objet
 * ENVELOPPANT arrivait en 2ᵉ position, donc `error instanceof Error` était faux
 * et la cause n'était pas dépouillée. Toute panne de l'annuaire chiffré, du
 * relais de confirmation d'appareil et du relais chiffré était **sans trace** —
 * le client reçoit un libellé fixe, c'est voulu ; que l'exploitation ne reçoive
 * rien ne l'était pas.
 *
 * ## Ce que ce témoin assert, et ce qu'il refuse d'asserter
 *
 * Il assert que la CAUSE est écrite, pas qu'un appel de journal a eu lieu. La
 * distinction est tout le défaut : les trois lignes s'exécutaient et
 * produisaient une ligne, et rien ne signalait qu'elle était muette. Un témoin
 * posé sur `expect(logger.error).toHaveBeenCalled()` serait resté VERT pendant
 * toute la vie du défaut.
 *
 * Il exerce donc le PUITS RÉEL — pino écrit sur `process.stdout` — et non un
 * double du logger, pour la même raison : un double rend ce qu'on lui dit, quel
 * que soit l'état de la signature qu'il imite.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';

import { registerE2EERoutes } from '../../routes/e2ee';
import { registerE2EEDeviceTrustRoutes } from '../../routes/e2ee-device-trust';
import { registerE2EESignalRoutes } from '../../routes/e2ee-signals';
import { LIBSIGNAL_PROTOCOL } from '@meeshy/shared/types/e2ee-directory';

const ALICE = 'a1'.repeat(12);
const SESSION = 'c3'.repeat(12);
const CONVERSATION = 'e9'.repeat(12);

/** Le texte qu'une panne interne doit faire apparaître au journal. */
const SENTINELLE = 'connect ECONNREFUSED 10.0.0.4:27017';

function captureStdout(): { readonly lines: () => string; readonly restore: () => void } {
  const written: string[] = [];
  const spy = jest.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown) => {
    written.push(typeof chunk === 'string' ? chunk : String(chunk));
    return true;
  }) as never);
  return { lines: () => written.join(''), restore: () => spy.mockRestore() };
}

/** Une authentification de test : l'appelant est toujours Alice, nommée par sa session. */
const auth = async (request: FastifyRequest) => {
  (request as unknown as { authContext: unknown }).authContext = {
    isAuthenticated: true,
    isAnonymous: false,
    userId: ALICE,
    sessionId: SESSION,
  };
};

/** Une dépendance dont CHAQUE méthode jette : la panne interne, par construction. */
function throwingDep(): Record<string, unknown> {
  return new Proxy(
    {},
    {
      get: () => async () => {
        throw new Error(SENTINELLE);
      },
    }
  );
}

async function appWith(register: (app: FastifyInstance) => void): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  register(app);
  await app.ready();
  return app;
}

type Cas = {
  readonly nom: string;
  readonly monter: (app: FastifyInstance) => void;
  /**
   * `Parameters<FastifyInstance['inject']>[0]` ne marche PAS : `inject` est
   * surchargée, et TypeScript en choisit une variante sans paramètre, si bien
   * que l'indexation `[0]` rend `TS2493` et que le type dérivé devient
   * `undefined`. La requête se déclare donc par sa FORME.
   */
  readonly requete: {
    readonly method: 'GET' | 'POST' | 'PUT' | 'DELETE';
    readonly url: string;
    readonly payload?: Record<string, unknown>;
  };
  readonly libelle: string;
};

const CAS: readonly Cas[] = [
  {
    nom: "l'annuaire chiffré",
    monter: (app) =>
      registerE2EERoutes(app, {
        auth,
        directory: throwingDep() as never,
        relay: throwingDep() as never,
        mayReadKeysOf: async () => true,
        closeSession: async () => true,
        closeBlockedUntil: async () => null,
      }),
    requete: { method: 'GET', url: `/e2ee/keys/${ALICE}/devices` },
    libelle: 'Erreur interne de l’annuaire chiffré',
  },
  {
    nom: 'le relais de confirmation d’appareil',
    monter: (app) => registerE2EEDeviceTrustRoutes(app, { auth, relay: throwingDep() as never }),
    requete: { method: 'GET', url: '/e2ee/devices/self/verifications' },
    libelle: 'Erreur interne du relais de confirmation',
  },
  {
    nom: 'le relais chiffré',
    monter: (app) => registerE2EESignalRoutes(app, { auth, signals: throwingDep() as never }),
    requete: {
      method: 'POST',
      url: `/e2ee/conversations/${CONVERSATION}/signals`,
      // La charge VALIDE : un 400 de schéma n'atteindrait pas la garde, donc
      // le témoin mesurerait un chemin qui n'est pas celui du défaut.
      payload: {
        protocol: LIBSIGNAL_PROTOCOL,
        senderDeviceId: 1,
        envelopes: [{ userId: 'b2'.repeat(12), deviceId: 1, registrationId: 201, type: 2, body: 'b3BhcXVl' }],
      },
    },
    libelle: 'Erreur interne du relais chiffré',
  },
];

describe('une panne interne des routes E2EE atteint le journal', () => {
  let capture: ReturnType<typeof captureStdout>;

  beforeEach(() => {
    capture = captureStdout();
  });

  afterEach(() => {
    capture.restore();
  });

  it.each(CAS.map((c) => [c.nom, c] as const))(
    '%s — la cause est ÉCRITE, et la charge ne la porte pas',
    async (_nom, cas) => {
      const app = await appWith(cas.monter);
      try {
        const res = await app.inject(cas.requete);

        // La porte a bien pris la branche « panne interne » : sans cela le
        // témoin mesurerait un chemin qui n'existe pas.
        expect(res.statusCode).toBe(500);

        const journal = capture.lines();
        // Le puits a-t-il PARLÉ ? Sans cette ligne, un témoin qui écoute le
        // mauvais puits rend la chaîne vide et passe ses assertions négatives.
        expect(journal.length).toBeGreaterThan(0);
        // Ce que #24814 répare : la CAUSE, pas la présence d'un appel.
        expect(journal).toContain(SENTINELLE);

        // Et ce que #24770 a réparé reste vrai : la charge sert un libellé fixe.
        expect(res.json().error).toBe(cas.libelle);
        expect(res.body).not.toContain(SENTINELLE);
      } finally {
        await app.close();
      }
    }
  );
});
