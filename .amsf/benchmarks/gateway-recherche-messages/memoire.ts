/**
 * Mémoire et blocage de la recherche globale quand plusieurs partent à la fois (#26911) :
 * 6 000 messages scellés de 4 000 caractères, trois traductions scellées, mot absent.
 * `remplir` écrit une fois une base locale vide ; `mesurer` la lit, dans un processus neuf par passage.
 * Commande et chiffres : ../gateway-recherche-messages.md
 */
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { createGatewayPrisma } from '../../../services/gateway/src/utils/gateway-prisma';
import { EncryptionService } from '../../../services/gateway/src/services/EncryptionService';
import { EncryptionHelper } from '../../../services/gateway/src/services/message-translation/EncryptionHelper';
import { searchMessagesForReader } from '../../../services/gateway/src/services/search/globalMessageSearch';

const { hostname } = new URL(process.env.DATABASE_URL ?? '');
if (hostname !== '127.0.0.1') throw new Error('ce banc écrit : il ne se joue que sur une base locale');
process.env.ENCRYPTION_MASTER_KEY = Buffer.alloc(32, 7).toString('base64');

const SIMULTANEOUS = Number(process.env.SIMULTANEOUS ?? 5);
const MESSAGES = 6_000;
const LENGTH = 4_000;
const prisma = createGatewayPrisma();
const id = (family: number, n: number): string => `${family.toString(16).padStart(4, '0')}${n.toString(16).padStart(20, '0')}`;
const [READER, THREAD] = [id(4, 1), id(2, 1)];
const at = (n: number): Date => new Date(Date.parse('2026-06-01T00:00:00.000Z') + n * 60_000);
const text = (n: number): string => `message ${n} `.concat('demain midi gare train plage repas dossier '.repeat(100)).slice(0, LENGTH);

async function fill(): Promise<void> {
  if ((await prisma.message.count()) > 0) throw new Error('la base n’est pas vide');
  await prisma.user.create({ data: { id: READER, username: 'lecteur', referralCode: 'BANC', displayName: 'Lecteur', firstName: 'L', lastName: 'L', email: 'lecteur@exemple.test', password: 'x', systemLanguage: 'fr', regionalLanguage: 'fr' } as never });
  await prisma.conversation.create({ data: { id: THREAD, identifier: 'banc', type: 'group', title: 'Banc', encryptionMode: 'server' } });
  await prisma.participant.create({ data: { id: id(5, 1), conversationId: THREAD, userId: READER, type: 'user', displayName: 'Lecteur', role: 'member', permissions: {}, joinedAt: at(-1000) } as never });
  const [service, helper] = [new EncryptionService(prisma), new EncryptionHelper(prisma)];
  const { metadata: { keyId } } = await service.sealAtRest({ plaintext: 'x', conversationId: THREAD, preferredKeyId: null });
  await prisma.conversation.update({ where: { id: THREAD }, data: { serverEncryptionKeyId: keyId } });
  for (let start = 0; start < MESSAGES; start += 250) {
    const data = await Promise.all(Array.from({ length: 250 }, async (_, k) => {
      const plaintext = text(start + k);
      const { ciphertext, metadata } = await service.sealAtRest({ plaintext, conversationId: THREAD, preferredKeyId: null });
      const translations = await Promise.all(['en', 'es', 'de'].map(async (language) => {
        const { encryptedContent: sealed, ...rest } = await helper.encryptTranslation(plaintext, THREAD);
        return [language, { text: sealed, ...rest, translationModel: 'medium', confidenceScore: 0.9, createdAt: at(start).toISOString() }] as const;
      }));
      return {
        id: id(16, start + k), conversationId: THREAD, senderId: id(5, 1), originalLanguage: 'fr', deletedAt: null, createdAt: at(start + k),
        content: '', isEncrypted: true, encryptionMode: 'server', encryptedContent: ciphertext, encryptionMetadata: { mode: 'server', ...metadata }, translations: Object.fromEntries(translations),
      };
    }));
    await prisma.message.createMany({ data: data as never });
  }
}

const search = () => searchMessagesForReader(prisma, { userId: READER, languages: ['fr'], query: 'zqxjv', limit: 20, protectionCaps: true });

async function measure(): Promise<void> {
  await prisma.participant.count();
  const loop = monitorEventLoopDelay({ resolution: 5 });
  loop.enable();
  const start = performance.now();
  const pages = await Promise.all(Array.from({ length: SIMULTANEOUS }, search));
  const elapsed = performance.now() - start;
  loop.disable();
  if (pages.some(({ data, pagination }) => data.length > 0 || pagination.hasMore)) throw new Error('le mot devait être absent, et tout lu');
  console.log(`| ${SIMULTANEOUS} | ${(process.resourceUsage().maxRSS / 1024).toFixed(0)} | ${(loop.max / 1e6).toFixed(0)} | ${elapsed.toFixed(0)} |`);
}

(process.argv[2] === 'remplir' ? fill() : measure()).then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
