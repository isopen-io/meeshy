/** #26548 — les types que la passerelle écrit dans le journal du Kernel : la liste déclarée, et ceux posés directement dans la base. */
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { KERNEL_EVENT_TYPES } from '../kernel-journal';

const KERNEL_SERVICES = join(__dirname, '..');

export const writtenKernelEvents = (): string[] => [
  ...new Set([
    ...KERNEL_EVENT_TYPES,
    ...readdirSync(KERNEL_SERVICES)
      .filter((name) => name.endsWith('.ts'))
      .flatMap((name) => [...readFileSync(join(KERNEL_SERVICES, name), 'utf8').matchAll(/eventType: '(KERNEL_[A-Z_]+)'/g)].map((match) => match[1])),
  ]),
];
