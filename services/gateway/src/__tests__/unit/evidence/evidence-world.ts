/** Un dépôt de fichiers, une clé de scellement et les index du coffre, jetables (#26336). */
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { prismaName } from '../../../migrations/named/declared-indexes';
import { SEALED_MESSAGE_COPY_INDEXES } from '../../../migrations/named/sealed-message-copy-indexes';
import type { World } from '../message-lifetime/mongo-world';

export const readAll = async (stream: Readable): Promise<string> => {
  const parts: Buffer[] = [];
  for await (const part of stream) parts.push(part as Buffer);
  return Buffer.concat(parts).toString('utf8');
};

export type Depot = {
  readonly root: string;
  /** Les fichiers ordinaires, ceux que les routes servent. */
  readonly served: () => Promise<readonly string[]>;
  /** Les fichiers du coffre. */
  readonly kept: () => Promise<readonly string[]>;
  readonly put: (key: string, content: string) => Promise<void>;
  readonly discard: () => Promise<void>;
};

/** Pose `UPLOAD_PATH` et `SECRETS_AT_REST_KEY` le temps d'un test ; `discard` les rend. */
export async function aDepot(): Promise<Depot> {
  const before = { UPLOAD_PATH: process.env.UPLOAD_PATH, SECRETS_AT_REST_KEY: process.env.SECRETS_AT_REST_KEY };
  const root = await mkdtemp(path.join(tmpdir(), 'meeshy-depot-'));
  process.env.UPLOAD_PATH = root;
  process.env.SECRETS_AT_REST_KEY = randomBytes(32).toString('base64');
  const files = async (): Promise<readonly string[]> => (await readdir(root, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)))
    .sort();
  return {
    root,
    served: async () => (await files()).filter((name) => !name.startsWith('.')),
    kept: async () => (await files()).filter((name) => name.startsWith('.evidence')),
    put: async (key, content) => {
      await mkdir(path.dirname(path.join(root, key)), { recursive: true });
      await writeFile(path.join(root, key), content);
    },
    discard: async () => {
      Object.entries(before).forEach(([name, value]) => {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      });
      await rm(root, { recursive: true, force: true });
    },
  };
}

export const layVaultIndexes = async (prisma: World): Promise<void> => {
  await prisma.$runCommandRaw({
    createIndexes: 'SealedMessageCopy',
    indexes: SEALED_MESSAGE_COPY_INDEXES.filter(({ collection }) => collection === 'SealedMessageCopy')
      .map((spec) => ({ name: prismaName(spec), key: spec.key, unique: spec.unique })),
  });
};

let serial = 0;

/** Une pièce jointe et son fichier, sous la forme de clé que les téléversements écrivent. */
export const anAttachment = async (
  prisma: World,
  depot: Depot,
  messageId: string,
  { content = 'des octets', key, ...over }: { readonly content?: string; readonly key?: string; readonly [field: string]: unknown } = {},
) => {
  const filePath = key ?? `2026/12/${'a'.repeat(24)}/fichier-${(serial += 1)}.jpg`;
  if (key === undefined) await depot.put(filePath, content);
  return prisma.messageAttachment.create({
    data: {
      messageId, fileName: path.basename(filePath), originalName: 'photo.jpg', mimeType: 'image/jpeg', fileSize: Buffer.byteLength(content),
      filePath, fileUrl: `/api/v1/attachments/file/${filePath}`, uploadedBy: 'a'.repeat(24), ...over,
    } as never,
  });
};
