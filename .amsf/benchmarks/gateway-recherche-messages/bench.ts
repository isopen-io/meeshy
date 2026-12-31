/**
 * Banc de la recherche de messages (#26911), sur un MongoDB réel et les vrais modules de la passerelle.
 * Commande et chiffres : ../gateway-recherche-messages.md
 */
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { createGatewayPrisma } from '../../../services/gateway/src/utils/gateway-prisma';
import { EncryptionService } from '../../../services/gateway/src/services/EncryptionService';
import { EncryptionHelper } from '../../../services/gateway/src/services/message-translation/EncryptionHelper';
import { NO_PERSONAL_HIDING } from '../../../services/gateway/src/services/personalHistoryFilter';
import { aliveForReader } from '../../../services/gateway/src/services/messaging/searchVisibleRows';
import { resolveSearchMessageIds } from '../../../services/gateway/src/routes/conversations/messages-list-views';
import { searchMessagesForReader } from '../../../services/gateway/src/services/search/globalMessageSearch';

const RUNS = Number(process.env.RUNS ?? 20);
const TRANSLATIONS = Number(process.env.TRANSLATIONS ?? 0);
const { hostname } = new URL(process.env.DATABASE_URL ?? '');
if (hostname !== '127.0.0.1') throw new Error('ce banc écrit : il ne se joue que sur une base locale vide');
process.env.ENCRYPTION_MASTER_KEY = Buffer.alloc(32, 7).toString('base64');

const prisma = createGatewayPrisma();
const id = (family: number, n: number): string => `${family.toString(16).padStart(4, '0')}${n.toString(16).padStart(20, '0')}`;
const at = (n: number): Date => new Date(Date.parse('2026-06-01T00:00:00.000Z') + n * 600_000);
const words = 'demain midi gare train plage repas dossier photo musique voyage maison travail merci bonjour semaine'.split(' ');
const phrase = (n: number, frequent: boolean): string =>
  `${frequent ? 'message ' : ''}${Array.from({ length: 14 }, (_, k) => words[(n * 7 + k * k) % words.length]).join(' ')}`;
const LANGUAGES = ['en', 'es', 'de'];

type Reader = { readonly user: string; readonly thread: string; readonly seat: string };

const conversation = async (reader: string, n: number, mode: string | null): Promise<Reader> => {
  const [thread, seat] = [id(2, n), id(5, n)];
  await prisma.conversation.create({ data: { id: thread, identifier: `banc-${n}`, type: 'group', title: `Banc ${n}`, encryptionMode: mode } });
  await prisma.participant.createMany({ data: [
    { id: seat, conversationId: thread, userId: reader, type: 'user', displayName: 'Lecteur', role: 'member', permissions: {}, joinedAt: at(-1000) },
    { id: id(3, n), conversationId: thread, type: 'user', displayName: 'Autrice', role: 'member', permissions: {}, joinedAt: at(-1000) },
  ] as never });
  return { user: reader, thread, seat };
};

const user = async (n: number): Promise<string> => {
  await prisma.user.create({ data: { id: id(4, n), username: `lecteur${n}`, referralCode: `BANC${n}`, displayName: 'Lecteur', firstName: 'L', lastName: 'L', email: `lecteur${n}@exemple.test`, password: 'x', systemLanguage: 'fr', regionalLanguage: 'fr' } as never });
  return id(4, n);
};

async function fill(n: number, thread: string, size: number, row: (rank: number) => Promise<object> | object): Promise<void> {
  for (let start = 0; start < size; start += 500) {
    const data = await Promise.all(Array.from({ length: Math.min(500, size - start) }, async (_, k) => ({
      id: id(16 + n, start + k), conversationId: thread, senderId: id(3, n), originalLanguage: 'fr', deletedAt: null, createdAt: at(start + k), ...(await row(start + k)),
    })));
    await prisma.message.createMany({ data: data as never });
  }
}

const clearTranslations = (n: number): object =>
  ({ translations: Object.fromEntries(LANGUAGES.map((language) => [language, { text: phrase(n + 3, n % 4 === 0), translationModel: 'medium', confidenceScore: 0.9, createdAt: at(n).toISOString() }])) });

/** Un lecteur : 2 100 messages scellés, 1 200 en clair dans deux autres fils, 130 pièces dont la moitié transcrites. */
async function sealedReader(): Promise<Reader> {
  const reader = await user(1);
  const sealed = await conversation(reader, 1, 'server');
  const service = new EncryptionService(prisma);
  const helper = new EncryptionHelper(prisma);
  const { metadata: { keyId } } = await service.sealAtRest({ plaintext: 'x', conversationId: sealed.thread, preferredKeyId: null });
  await prisma.conversation.update({ where: { id: sealed.thread }, data: { serverEncryptionKeyId: keyId } });
  const seal = async (n: number): Promise<object> => {
    const { ciphertext, metadata } = await service.sealAtRest({ plaintext: phrase(n, n % 4 === 0), conversationId: sealed.thread, preferredKeyId: null });
    const translations = await Promise.all(LANGUAGES.slice(0, TRANSLATIONS).map(async (language) => {
      const { encryptedContent: text, ...rest } = await helper.encryptTranslation(phrase(n + 3, n % 4 === 0), sealed.thread);
      return [language, { text, ...rest, translationModel: 'medium', confidenceScore: 0.9, createdAt: at(n).toISOString() }] as const;
    }));
    return { content: '', isEncrypted: true, encryptionMode: 'server', encryptedContent: ciphertext, encryptionMetadata: { mode: 'server', ...metadata }, ...(TRANSLATIONS ? { translations: Object.fromEntries(translations) } : {}) };
  };
  await fill(1, sealed.thread, 2_100, seal);
  for (const n of [2, 3]) {
    const { thread } = await conversation(reader, n, null);
    await fill(n, thread, 600, (rank) => ({ content: phrase(rank, rank % 4 === 0), ...(rank % 10 === 0 && TRANSLATIONS ? clearTranslations(rank) : {}) }));
    await prisma.messageAttachment.createMany({ data: Array.from({ length: 65 }, (_, k) => ({
      id: id(32 + n, k), messageId: id(16 + n, k * 9), fileName: `f${k}`, originalName: `piece-${k}.m4a`, mimeType: 'audio/m4a', fileSize: 1, filePath: `p${n}-${k}`, fileUrl: `u${n}-${k}`, uploadedBy: reader,
      ...(k % 2 ? { transcription: { text: phrase(k, false), language: 'fr', type: 'audio', segments: [] } } : {}),
    })) as never });
  }
  return sealed;
}

/** Un lecteur : 12 000 messages en clair, tous traduits en trois langues. */
async function translatedReader(): Promise<Reader> {
  const reader = await conversation(await user(2), 4, null);
  await fill(4, reader.thread, 12_000, (rank) => ({ content: phrase(rank, rank % 4 === 0), ...clearTranslations(rank) }));
  return reader;
}

const at95 = (sorted: readonly number[], share: number): string => sorted[Math.min(sorted.length - 1, Math.ceil(share * sorted.length) - 1)].toFixed(0);

async function measure(name: string, search: () => Promise<number>): Promise<void> {
  const found = await search();
  await search();
  const loop = monitorEventLoopDelay({ resolution: 1 });
  const times: number[] = [];
  loop.enable();
  for (let run = 0; run < RUNS; run += 1) {
    const start = performance.now();
    await search();
    times.push(performance.now() - start);
  }
  loop.disable();
  const sorted = [...times].sort((a, b) => a - b);
  console.log(`| ${name} | ${found} | ${at95(sorted, 0.5)} | ${at95(sorted, 0.95)} | ${(loop.max / 1e6).toFixed(0)} |`);
}

const everywhere = ({ user: userId }: Reader, query: string) => async (): Promise<number> =>
  (await searchMessagesForReader(prisma, { userId, languages: ['fr'], query, limit: 20, protectionCaps: true })).data.length;
const inThread = ({ thread, seat }: Reader, term: string) => async (): Promise<number> =>
  (await resolveSearchMessageIds(prisma, { conversationId: thread, base: { conversationId: thread, deletedAt: null }, hiding: NO_PERSONAL_HIDING, served: aliveForReader(prisma, seat), term, wanted: 21 })).ids.length;

async function main(): Promise<void> {
  if ((await prisma.message.count()) > 0) throw new Error('la base n’est pas vide');
  const [sealed, translated] = [await sealedReader(), await translatedReader()];
  console.log(`${TRANSLATIONS} traduction(s) par message scellé, ${RUNS} passages\n| recherche | trouvés | p50 ms | p95 ms | blocage max ms |\n|---|---|---|---|---|`);
  for (const [label, reader] of [['2 100 scellés', sealed], ['12 000 traduits en clair', translated]] as const) {
    for (const [kind, term] of [['mot absent', 'zqxjv'], ['mot fréquent', 'message']] as const) {
      await measure(`globale, ${label}, ${kind}`, everywhere(reader, term));
      await measure(`fil, ${label}, ${kind}`, inThread(reader, term));
    }
  }
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
