/**
 * MES PAS DU JOUR (#18750) — ce que le module ne fait JAMAIS, gardé à la source : aucun journal, aucun
 * push, aucune ligne `Notification`, aucune annonce SyncPill, aucun message de conversation. Une donnée de
 * santé par inférence ne laisse aucune trace au-delà de l'état scellé du jour.
 *
 * @jest-environment node
 */
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { describe, it, expect } from '@jest/globals';

const MODULE = join(__dirname, '../../../../services/activity');
const files = readdirSync(MODULE).filter((name) => name.endsWith('.ts'));
const read = (name: string): string => readFileSync(join(MODULE, name), 'utf8');

describe('le module des pas du jour, à la source', () => {
  it('le balayage voit bien les cinq fichiers du module', () => {
    expect([...files].sort()).toEqual(['activityAccess.ts', 'activityDeps.ts', 'activityRelay.ts', 'activitySettings.ts', 'activityStore.ts']);
  });

  it('aucun journal : ni logger importé, ni console', () => {
    expect(files.filter((name) => /logger|console\./.test(read(name)))).toEqual([]);
  });

  it('aucun push, aucune annonce SyncPill, aucune ligne Notification, aucun message de conversation', () => {
    expect(files.filter((name) => /PushNotificationService|sendToUser|inConversation|announcement|\bnotification\.(create|upsert)|\bNotificationService\b|\bmessage\.create|MessagingService/.test(read(name)))).toEqual([]);
  });
});
