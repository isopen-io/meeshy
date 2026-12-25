/** Les routes de l'essai (#26067) : ce qu'elles refusent sans jamais tomber en panne, ce qu'elles bornent, ce qu'elles ne journalisent pas. */
import rateLimit from '@fastify/rate-limit';
import * as opaque from '@serenity-kit/opaque';
import Fastify, { type FastifyRequest } from 'fastify';
import { KERNEL_CODE_CHANGES_PER_HOUR } from '../../../routes/me/kernel-http';
import routes from '../../../routes/me/kernel';
import { rateLimitRefusalResponse } from '../../../utils/rate-limit-refusal';
import { KERNEL_OPAQUE_SERVER_IDENTIFIER, serenityKernelOpaqueServer } from '../KernelOpaqueServer';
import { KERNEL_CATEGORIES } from '../KernelVaultService';
import { fakeKernelPrisma } from './kernel-fake-prisma';
import { sealedKey } from './kernel-sealed-fixtures';

const identifiers = { server: KERNEL_OPAQUE_SERVER_IDENTIFIER };
const keyStretching = 'memory-constrained' as const;
const CODE = '483920';

async function harness() {
  await opaque.ready;
  const logged: string[] = [];
  const app = Fastify({ logger: { level: 'trace', stream: { write: (line: string) => { logged.push(line); } } } });
  app.setErrorHandler((error, _request, reply) => {
    const refusal = rateLimitRefusalResponse(error);
    return refusal ? reply.code(429).send(refusal) : reply.code(500).send({ error: 'panne' });
  });
  await app.register(rateLimit, { global: false });
  const prisma = fakeKernelPrisma();
  app.decorate('prisma', prisma as never);
  app.decorate('authenticate', (async (request: FastifyRequest) => {
    Object.assign(request, { authContext: { isAuthenticated: true, sessionId: String(request.headers['x-test-device'] ?? '1').repeat(24), registeredUser: { id: String(request.headers['x-test-user'] ?? 'a').repeat(24) } } });
  }) as never);
  const effects = { async sendAlert() {}, async recordSecurityEvent() {}, emitState() {}, async removeBlobs() {} };
  await app.register(routes, { opaque: serenityKernelOpaqueServer(opaque.server.createSetup()), effects, store: {} as never });
  const post = async (url: string, payload: object, headers: Record<string, string> = {}) => {
    const response = await app.inject({ method: 'POST', url, payload, headers });
    return { status: response.statusCode, body: response.json() };
  };
  const registration = opaque.client.startRegistration({ password: CODE });
  const started = await post('/kernel/setup/start', { registrationRequest: registration.registrationRequest });
  const { registrationRecord } = opaque.client.finishRegistration({
    password: CODE, registrationResponse: started.body.data.registrationResponse, clientRegistrationState: registration.clientRegistrationState, identifiers, keyStretching,
  });
  const proposal = { registrationRecord, wrappedMasterKey: sealedKey('mk'), categories: KERNEL_CATEGORIES.map((category) => ({ category, wrappedKey: sealedKey(category) })), epoch: 1 };
  const login = opaque.client.startLogin({ password: CODE });
  const trial = await post('/kernel/setup/trial', { ...proposal, startLoginRequest: login.startLoginRequest });
  const { finishLoginRequest } = opaque.client.finishLogin({ password: CODE, loginResponse: trial.body.data.loginResponse, clientLoginState: login.clientLoginState, identifiers, keyStretching })!;
  return { prisma, post, proposal, startLoginRequest: login.startLoginRequest, proof: { trialToken: trial.body.data.trialToken as string, finishLoginRequest }, logged };
}

describe('les routes de l’essai du code (#26067)', () => {
  it('une preuve mal formée se refuse en 400, jamais en panne ; la bonne crée le Kernel', async () => {
    const h = await harness();
    const malformed = ['x', 5, true, [], {}, { trialToken: 1, finishLoginRequest: 'a' }, { ...h.proof, trialToken: 'A'.repeat(100) }, { ...h.proof, finishLoginRequest: 'A'.repeat(86) }];
    for (const proof of malformed) {
      const { status, body } = await h.post('/kernel/setup/finish', { ...h.proposal, proof });
      expect([status, body.code]).toEqual([400, 'KERNEL_INVALID_INPUT']);
    }
    expect((await h.post('/kernel/setup/finish', { ...h.proposal, proof: h.proof })).status).toBe(200);
    expect((await h.post('/kernel/setup/trial', { ...h.proposal, startLoginRequest: h.startLoginRequest })).status).toBe(409);
    expect(h.logged.join('')).not.toContain(h.proof.trialToken.slice(0, 40));
  });

  it('l’ouverture note la session de compte qui la demande, et rouvre après un lancement en refermant la précédente (#22782)', async () => {
    const h = await harness();
    await h.post('/kernel/setup/finish', { ...h.proposal, proof: h.proof });
    const open = async (extra: object) => {
      const login = opaque.client.startLogin({ password: CODE });
      const { body } = await h.post('/kernel/unlock/start', { startLoginRequest: login.startLoginRequest });
      const { finishLoginRequest } = opaque.client.finishLogin({ password: CODE, loginResponse: body.data.loginResponse, clientLoginState: login.clientLoginState, identifiers, keyStretching })!;
      return h.post('/kernel/unlock/finish', { loginId: body.data.loginId, finishLoginRequest, ...extra });
    };
    const accounts = () => h.prisma.kernelSession.rows.map((row: { accountSessionId?: string | null }) => row.accountSessionId);
    expect(accounts()).toEqual(['1'.repeat(24)]);
    await open({});
    expect(accounts()).toHaveLength(2);
    expect((await open({ firstSinceLaunch: true })).status).toBe(200);
    expect(accounts()).toEqual(['1'.repeat(24)]);
  });

  it.each(['/kernel/code/start', '/kernel/code/trial'])('%s se borne par compte, sans gêner un autre compte', async (url) => {
    const h = await harness();
    const body = { target: 'VAULT', registrationRecord: h.proposal.registrationRecord, wrappedKey: sealedKey('mk'), startLoginRequest: h.startLoginRequest, registrationRequest: 'x' };
    for (let n = 0; n < KERNEL_CODE_CHANGES_PER_HOUR; n += 1) expect([400, 403]).toContain((await h.post(url, body)).status);
    const refused = await h.post(url, body);
    expect([refused.status, refused.body.code]).toEqual([429, 'KERNEL_TOO_MANY_CODE_CHANGES']);
    expect([400, 403]).toContain((await h.post(url, body, { 'x-test-user': 'b' })).status);
  });
});
