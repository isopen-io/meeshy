/**
 * #9712 — `robots.txt` laisse les robots d'APERÇU déplier une invitation.
 *
 * Twitterbot (X) et LinkedInBot lisent `robots.txt` avant de déplier un lien :
 * sous le seul groupe `*`, qui ferme `/chat`, ils ne demandaient jamais la page
 * d'aperçu que Traefik leur réserve. Leur groupe ouvre `/chat/` et garde fermé
 * tout le reste — un groupe nommé REMPLACE le groupe `*` pour ce robot.
 *
 * Le témoin applique la règle de la RFC 9309 (groupe du robot, sinon `*` ; la
 * règle la plus longue gagne ; à longueur égale, `Allow`) au fichier publié.
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

type Rule = { readonly allow: boolean; readonly path: string };
type Group = { readonly agents: readonly string[]; readonly rules: readonly Rule[] };

const ROBOTS = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'robots.txt'), 'utf8');

const groups = (text: string): readonly Group[] => {
  const parsed: { agents: string[]; rules: Rule[] }[] = [];
  let current: { agents: string[]; rules: Rule[] } | null = null;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/#.*/, '').trim();
    const [field = '', ...rest] = line.split(':');
    const value = rest.join(':').trim();
    const key = field.trim().toLowerCase();
    if (key === 'user-agent') {
      if (!current || current.rules.length > 0) {
        current = { agents: [], rules: [] };
        parsed.push(current);
      }
      current.agents.push(value.toLowerCase());
    } else if ((key === 'allow' || key === 'disallow') && current) {
      current.rules.push({ allow: key === 'allow', path: value });
    }
  }
  return parsed;
};

const allowed = (agent: string, path: string): boolean => {
  const all = groups(ROBOTS);
  const group = all.find((g) => g.agents.some((a) => a !== '*' && agent.toLowerCase().startsWith(a)))
    ?? all.find((g) => g.agents.includes('*'));
  const matching = (group?.rules ?? []).filter((rule) => rule.path !== '' && path.startsWith(rule.path));
  const best = matching.sort((a, b) => b.path.length - a.path.length || Number(b.allow) - Number(a.allow))[0];
  return best?.allow ?? true;
};

const PREVIEW_BOTS = ['Twitterbot', 'LinkedInBot', 'facebookexternalhit', 'Slackbot-LinkExpanding', 'Discordbot', 'TelegramBot', 'WhatsApp'];

describe('robots.txt — les robots d’aperçu déplient une invitation, rien de plus', () => {
  for (const bot of PREVIEW_BOTS) {
    test(`${bot} peut demander /chat/<lien>`, () => {
      expect(allowed(bot, '/chat/mshy_abc')).toBe(true);
    });

    test(`${bot} reste fermé aux écrans qui n’existent que connecté`, () => {
      for (const path of ['/settings', '/conversations', '/api/v1/conversations', '/chat', '/links', '/admin', '/call/x']) {
        expect(allowed(bot, path)).toBe(false);
      }
      expect(allowed(bot, '/about')).toBe(true);
    });

    test(`${bot} déplie les adresses qui ont un aperçu (#10192)`, () => {
      for (const path of ['/', '/en', '/world', '/login', '/signup', '/chats', '/c/64f0c0ffee0000000000abcd', '/l/Ab3xYz', '/about']) {
        expect(allowed(bot, path)).toBe(true);
      }
    });
  }

  test('les moteurs de recherche, eux, restent hors de /chat, /chats et /l/', () => {
    for (const engine of ['Googlebot', 'Bingbot']) {
      for (const path of ['/chat/mshy_abc', '/chats', '/l/Ab3xYz']) expect(allowed(engine, path)).toBe(false);
    }
  });
});

/** #21168 — directive porteur 2026-11-30 : les CONTENUS publics s'indexent et se déplient, pour tous les robots. */
const CONTENT_PATHS = [
  '/post/64f0c0ffee0000000000abcd',
  '/feeds/post/64f0c0ffee0000000000abcd',
  '/p/64f0c0ffee0000000000abcd',
  '/reel/64f0c0ffee0000000000abcd',
  '/story/64f0c0ffee0000000000abcd',
  '/s/64f0c0ffee0000000000abcd',
  '/mood/64f0c0ffee0000000000abcd',
  '/u/zoe',
  '/hashtag/meeshy',
];
const EVERY_ROBOT = ['Googlebot', 'Bingbot', 'GPTBot', 'ClaudeBot', 'PerplexityBot', ...PREVIEW_BOTS];

describe('robots.txt — les contenus publics sont ouverts à tous les robots (#21168)', () => {
  for (const robot of EVERY_ROBOT) {
    test(`${robot} peut demander une publication, un profil et un hashtag`, () => {
      for (const path of CONTENT_PATHS) expect(allowed(robot, path)).toBe(true);
    });

    test(`${robot} reste hors des réglages, des conversations et de l’API`, () => {
      for (const path of ['/settings', '/conversations', '/api/v1/posts', '/admin', '/notifications']) {
        expect(allowed(robot, path)).toBe(false);
      }
    });
  }
});
