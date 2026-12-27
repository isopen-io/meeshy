/**
 * #17086 — l'émission par LANGUE, site unique, et son enrobage PAR GROUPE.
 *
 * Elle vivait deux fois, une par transport, avec la même doctrine multi-nœud
 * écrite deux fois et déjà divergente. Son seul appelant est aujourd'hui le
 * diffuseur commun, `newMessage/broadcastNewMessage.ts` (#26576).
 *
 * Les DEUX portaient aussi le même défaut de granularité : la diffusion
 * inter-nœuds et les émissions par groupe de langue sont indépendantes, et une
 * seule exception les perdait toutes. Un double qui lève par ROOM le montre ;
 * un double qui lève partout ne prouverait que la survie à un harnais mort.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

import { emitMessageNewByLanguage, type MessageNewByLanguageIO } from '../messageNewByLanguage';

const ROOM = 'conversation:c1';

type Served = { rooms: string[]; except: string[]; payload: { translations?: Array<{ targetLanguage: string }> } };

function ioWith(localSockets: readonly string[], throwOn: readonly string[] = []) {
  const served: Served[] = [];
  const operator = (rooms: string[], except: string[] = []): ReturnType<MessageNewByLanguageIO['to']> => ({
    to: (room: string | string[]) => operator([...rooms, ...[room].flat()], except),
    except: (r) => operator(rooms, [...except, ...[r].flat()]),
    emit: (_event, payload) => {
      const hit = rooms.find((r) => throwOn.includes(r));
      if (hit) throw new TypeError(`encodeur en défaut sur ${hit}`);
      served.push({ rooms, except, payload: payload as never });
      return undefined;
    },
  });
  return {
    io: {
      to: (room: string | string[]) => operator([room].flat()),
      sockets: { adapter: { rooms: new Map([[ROOM, new Set(localSockets)]]) } },
    } as unknown as MessageNewByLanguageIO,
    served,
  };
}

const PAYLOAD = {
  id: 'm1',
  originalLanguage: 'fr',
  translations: [
    { targetLanguage: 'en', translatedContent: 'hello' },
    { targetLanguage: 'es', translatedContent: 'hola' },
  ],
} as never;

/** s1 → un lecteur anglophone ; s2 → un hispanophone. Deux groupes distincts. */
const lookups = {
  socketToUser: (sid: string) => ({ s1: 'u1', s2: 'u2' })[sid],
  resolveLanguages: (uid: string) => ({ u1: ['en'], u2: ['es'] })[uid],
  userLanguage: (uid: string) => ({ u1: 'en', u2: 'es' })[uid],
};

const base = { room: ROOM, payload: PAYLOAD, exclusion: {}, ...lookups };
const langsOf = (s: Served) => (s.payload.translations ?? []).map((t) => t.targetLanguage).sort();

describe('#17086 — émission par langue : chaque groupe survit à la perte des autres', () => {
  it('la diffusion inter-nœuds qui lève laisse les DEUX groupes de langue servis', () => {
    const { io, served } = ioWith(['s1', 's2'], [ROOM]);

    emitMessageNewByLanguage({ ...base, io });

    expect(served.map((s) => s.rooms)).toEqual([['s1'], ['s2']]);
    // La charge n'a pas de traduction `fr` : le français est la langue
    // D'ORIGINE, donc le contenu lui-même. Chaque groupe garde sa seule
    // traduction utile — c'est tout le gain que l'élagage mesure.
    expect(served.map(langsOf)).toEqual([['en'], ['es']]);
  });

  it("un groupe dont l'émission lève n'emporte pas l'autre groupe", () => {
    const { io, served } = ioWith(['s1', 's2'], ['s1']);

    emitMessageNewByLanguage({ ...base, io });

    expect(served.map((s) => s.rooms)).toEqual([[ROOM], ['s2']]);
  });

  it("la panne est NOMMÉE à l'appelant avec son audience, une fois par perte", () => {
    const { io } = ioWith(['s1', 's2'], [ROOM, 's2']);
    const labels: string[] = [];

    emitMessageNewByLanguage({ ...base, io, onEmissionError: (_e, label) => labels.push(label) });

    expect(labels).toEqual([
      `message:new (langue · nœuds distants ${ROOM})`,
      'message:new (langue es,fr · 1 socket(s))',
    ]);
  });

  it("NOMINAL : une diffusion inter-nœuds excepté les sockets LOCAUX et l'expéditeur, puis une émission élaguée par groupe", () => {
    const { io, served } = ioWith(['s1', 's2']);

    emitMessageNewByLanguage({ ...base, io, exclusion: { excludeUserId: 'u-sender' } });

    expect(served).toHaveLength(3);
    expect(served[0]).toMatchObject({ rooms: [ROOM], except: ['s1', 's2', 'user:u-sender'] });
    expect(langsOf(served[0] as Served)).toEqual(['en', 'es']);
    expect(served.slice(1).map((s) => s.rooms)).toEqual([['s1'], ['s2']]);
  });

  it("un expéditeur ANONYME est exclu par son SOCKET — ce que la jumelle REST/ZMQ ne savait pas faire", () => {
    const { io, served } = ioWith(['s1', 's2']);

    emitMessageNewByLanguage({ ...base, io, exclusion: { excludeSocketId: 's1' } });

    // L'assertion porte sur l'INTENTION — les deux sockets locaux et celui de
    // l'expéditeur sont exceptés — et non sur la forme exacte du tableau, qui
    // porte `s1` deux fois (il est déjà dans `[...localSocketIds]`). Geler le
    // doublon ferait tomber ce témoin pour une non-raison le jour où quelqu'un
    // dédoublonne `exceptForRemote` (constat C12 de l'audit).
    expect(served[0]?.rooms).toEqual([ROOM]);
    expect(new Set(served[0]?.except)).toEqual(new Set(['s1', 's2']));
    expect(served.slice(1).map((s) => s.rooms)).toEqual([['s2']]);
  });

  it('une room sans socket LOCAL ne diffuse QUE vers les nœuds distants', () => {
    const { io, served } = ioWith([]);

    emitMessageNewByLanguage({ ...base, io });

    expect(served).toEqual([{ rooms: [ROOM], except: [], payload: PAYLOAD }]);
  });

  it('un invité « pt-BR » garde sa traduction « pt », rangée sous deux lettres', () => {
    const { io, served } = ioWith(['s1']);
    const payload = { id: 'm1', originalLanguage: 'fr', translations: [
      { targetLanguage: 'pt', translatedContent: 'olá' },
      { targetLanguage: 'en', translatedContent: 'hello' },
    ] } as never;

    emitMessageNewByLanguage({ ...base, io, payload, resolveLanguages: () => [], userLanguage: () => 'pt-BR' });

    expect(served.slice(1).map(langsOf)).toEqual([['pt']]);
  });

  it('un lecteur sans liste résolue est servi dans la langue de sa connexion', () => {
    const { io, served } = ioWith(['s2']);

    emitMessageNewByLanguage({ ...base, io, resolveLanguages: () => [] });

    expect(served.slice(1).map(langsOf)).toEqual([['es']]);
  });

  it('une socket que personne ne nomme reçoit quand même le message, dans sa langue d’origine', () => {
    const { io, served } = ioWith(['s-inconnue']);

    emitMessageNewByLanguage({ ...base, io });

    expect(served.slice(1).map((s) => [s.rooms, langsOf(s)])).toEqual([[['s-inconnue'], []]]);
  });

  it('deux lecteurs de mêmes langues partagent UNE émission', () => {
    const { io, served } = ioWith(['s1', 's2']);

    emitMessageNewByLanguage({ ...base, io, resolveLanguages: () => ['en'] });

    expect(served.slice(1).map((s) => s.rooms)).toEqual([['s1', 's2']]);
  });
});
