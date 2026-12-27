/**
 * AUCUN TEXTE DE CONVERSATION NE PART VERS L'ANCIEN CANAL DE L'AGENT (#24282).
 *
 * La passerelle recopiait vers `services/agent` chaque message qu'elle savait lire, tête-à-tête
 * compris, que l'agent soit allumé ou non. Le retrait se garde ici : `sendEvent` du client ZMQ
 * n'a aucun appelant de production, et l'événement n'est composé nulle part.
 */
import { describe, expect, it } from '@jest/globals';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, resolve } from 'path';

const SRC = resolve(__dirname, '../..');
const CLIENT = 'services/zmq-agent/ZmqAgentClient.ts';

const productionSources = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return entry === '__tests__' || entry === '__mocks__' ? [] : productionSources(path);
    return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : [];
  });

const sources = productionSources(SRC).map((path) => ({ path: relative(SRC, path), text: readFileSync(path, 'utf8') }));

describe("l'agent ne reçoit aucune conversation", () => {
  it('le balayage voit bien la passerelle', () => {
    expect(sources.length).toBeGreaterThan(500);
    expect(sources.map(({ path }) => path)).toContain(CLIENT);
  });

  it("aucun site ne compose `agent:new-message`", () => {
    expect(sources.filter(({ text }) => text.includes('agent:new-message')).map(({ path }) => path)).toEqual([]);
  });

  it("aucun site hors du client n'écrit sur le canal de l'agent", () => {
    const writers = sources.filter(({ path, text }) => path !== CLIENT && /agentClient\??\.sendEvent\(/.test(text));
    expect(writers.map(({ path }) => path)).toEqual([]);
  });
});
