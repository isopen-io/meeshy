/** Le relais commun ne laisse aucune trace d'un état de santé ou de mouvement : ni journal, ni push, ni notification, ni message. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from '@jest/globals';

const CODE = ['../registeredState.ts', '../relayKit.ts']
  .map((file) => readFileSync(join(__dirname, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''))
  .join('\n');

describe('le relais commun des états rangés, à la source', () => {
  it('n’importe aucun journal et n’écrit rien à la console', () => {
    expect(CODE).toMatch(/registeredStateRelay[\s\S]*servedUnlessBusy/);
    expect(CODE).not.toMatch(/logger|console\.|\blog\w*\(/i);
  });

  it('ne pousse rien, ne range aucune notification, n’écrit aucun message', () => {
    expect(CODE).not.toMatch(/notification|sendPush|sendToUser|MessagingService|\bmessage\.create/i);
  });

  it('ne nomme aucun état : ce qui est propre à l’un reste chez lui', () => {
    expect(CODE).not.toMatch(/sleep|motion|activity|battery/i);
  });
});
