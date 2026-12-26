import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  SUGGESTED_REPLIES_KOTLIN_PATH,
  SUGGESTED_REPLIES_REPO_ROOT,
  SUGGESTED_REPLIES_SWIFT_PATH,
  renderSuggestedRepliesMirrors,
} from '../scripts/generate-suggested-replies-mirrors';
import { SUGGESTED_REPLY_PHRASES } from '../utils/suggested-replies/catalog';

const read = (path: string): string => readFileSync(join(SUGGESTED_REPLIES_REPO_ROOT, path), 'utf8');

describe('le catalogue des réponses suggérées — ses miroirs Swift et Kotlin sont GÉNÉRÉS (#22906)', () => {
  it('chaque miroir committé est identique au rendu : un écart se corrige par `bun run suggested-replies:generate`', () => {
    renderSuggestedRepliesMirrors().forEach((mirror) => {
      expect(read(mirror.path), mirror.path).toBe(mirror.content);
    });
  });

  it('chaque phrase du plancher est déclarée dans les deux miroirs', () => {
    const count = Object.values(SUGGESTED_REPLY_PHRASES).flatMap((byLanguage) => Object.values(byLanguage).flat()).length;
    expect(read(SUGGESTED_REPLIES_SWIFT_PATH).match(/SuggestedReplyPhrase\(stance: /g)?.length).toBe(count);
    expect(read(SUGGESTED_REPLIES_KOTLIN_PATH).match(/SuggestedReplyPhrase\("/g)?.length).toBe(count);
  });
});
