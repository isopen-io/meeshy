/**
 * #26334 — CLIQUET : une lecture de `Message` qui écarte les supprimés écarte
 * aussi les échus.
 *
 * `deletedAt: null` est l'aveu qu'une requête SERT (ou compte) des messages
 * vivants ; `messageLifetimeOpen()` est la seconde moitié de cette question.
 * Un lecteur ajouté demain avec la première et sans la seconde servirait un
 * message que sa conversation a cessé de montrer.
 *
 * CE QU'IL NE VOIT PAS, et que chaque porte garde donc par son propre témoin :
 * une lecture par `findUnique`, une lecture qui n'écarte même pas les supprimés,
 * une requête brute (`findRaw`, `aggregateRaw`), et les tables qui portent une
 * COPIE du contenu, comme `MessageEnvelope`.
 *
 * Trois balayages, parce qu'aucun ne voit tout : les APPELS
 * `….message.<lecture>(…)`, les CLAUSES construites ailleurs (`whereClause`,
 * `base`, `message: { … }` d'une relation) — le deuxième a trouvé les réactions
 * d'une conversation, que le premier ne pouvait pas voir —, et la clause NOMMÉE
 * avant l'appel (`const where = { deletedAt: null }`), que le deuxième ne prend
 * pas pour une clause de message tant qu'aucune de ses clés ne le dit : la liste
 * des messages de la plateforme y échappait (#26371).
 */
import { withinMessageLifetime } from '@meeshy/shared/utils/message-lifetime';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { historyFloorClause } from '../services/historyFloor';

const ROOT = join(__dirname, '..');
const READ = /\.message\s*\.(?:findMany|findFirst|findFirstOrThrow|count|groupBy|aggregate)\(/g;

/** Les lectures qui gardent les échus, chacune avec sa raison. */
const DECLARED: Readonly<Record<string, { readonly reads: number; readonly reason: string }>> = {
  'routes/admin/analytics.ts': { reads: 7, reason: 'décomptes de plateforme, sans contenu' },
  'routes/admin/dashboard.ts': { reads: 2, reason: 'décomptes de plateforme, sans contenu' },
  'routes/admin/languages.ts': { reads: 2, reason: 'décomptes par langue, sans contenu' },
  'routes/admin/messages.ts': { reads: 9, reason: 'décomptes de plateforme, sans contenu' },
  'routes/admin/system-rankings.ts': { reads: 4, reason: 'classements : des décomptes, sans contenu' },
  'routes/admin/user-member-stats.ts': { reads: 1, reason: 'décompte de messages envoyés' },
  'routes/user-stats.ts': { reads: 3, reason: 'statistiques de l’auteur : ce qu’il a envoyé reste envoyé' },
  'routes/users/preferences.ts': { reads: 2, reason: 'tableau de bord : décomptes d’envois, sans contenu' },
  'services/ConversationMessageStatsService.ts': { reads: 1, reason: 'recompte total ; le retrait du balayage décompte la même ligne' },
  'services/ConversationStatsService.ts': { reads: 1, reason: 'décompte par langue, sans contenu' },
  'services/achievements/GlobalAchievements.ts': { reads: 1, reason: 'succès : décompte d’envois' },
  'services/battery/batteryContext.ts': { reads: 1, reason: 'qui a parlé, jamais quoi' },
  'services/engagement/engagementAxisHistory.ts': { reads: 1, reason: 'historique d’activité, sans contenu' },
  'services/messaging/anonymizeDeletedAccountMessages.ts': { reads: 1, reason: 'purge du compte : sa seconde passe vide ce que le balayage a déjà fermé' },
  'services/messaging/messagePostSaveEffects.ts': { reads: 1, reason: 'répétition dans la conversation globale, qui n’a pas de durée de vie' },
  'services/onboarding/OnboardingService.ts': { reads: 1, reason: 'conversation globale, qui n’a pas de durée de vie' },
  'services/posts/directContactVisibility.ts': { reads: 1, reason: 'qui a parlé, jamais quoi' },
};

const MAINTENANCE = 'maintenance ou écriture : ne sert aucun message';

/** Les clauses hors appel direct qui gardent les échus, ou les écartent autrement. */
const DECLARED_CLAUSES: Readonly<Record<string, { readonly clauses: number; readonly reason: string }>> = {
  'routes/admin/conversation-attachments-sovereign.ts': { clauses: 1, reason: 'lecture souveraine, tracée ; son régime est #26336' },
  'routes/admin/conversation-messages-sovereign.ts': { clauses: 1, reason: 'lecture souveraine, tracée ; son régime est #26336' },
  'services/conversations/obsoleteConversation.ts': { clauses: 1, reason: MAINTENANCE },
  'services/messaging/afterReadDeparture.ts': { clauses: 1, reason: 'une flamme se consomme encore : sa destruction est promise' },
  'services/messaging/captureNoticeRetention.ts': { clauses: 1, reason: MAINTENANCE },
  'services/messaging/captureNoticeVisibility.ts': { clauses: 1, reason: 'dit ce qui se CACHE, jamais ce qui se sert' },
  'services/messaging/consumeAfterReadMessages.ts': { clauses: 1, reason: 'une flamme se consomme encore : sa destruction est promise' },
  'services/messaging/messageDedupProjection.ts': { clauses: 1, reason: 'repli par contenu : les deux dernières secondes. Le rejeu par clé d’envoi, lui, n’a pas d’âge (décision #26334, limites connues)' },
  'services/messaging/quoteCascade.ts': { clauses: 1, reason: 'cascade de purge, pas une lecture servie' },
};

/** Les clauses nommées avant l'appel qui gardent les échus. */
const DECLARED_NAMED: Readonly<Record<string, string>> = {
  'routes/admin/conversation-messages-sovereign.ts': 'lecture souveraine, tracée ; son régime est #26336',
  'routes/user-stats.ts': 'statistiques de l’auteur : ce qu’il a envoyé reste envoyé',
};

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' || entry.name === 'migrations' ? [] : sources(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : [];
  });

const callAt = (source: string, open: number): string => {
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '(') depth += 1;
    if (source[i] === ')') depth -= 1;
    if (depth === 0) return source.slice(open, i + 1);
  }
  return source.slice(open);
};

const corpus = sources(ROOT).map((path) => ({
  file: relative(ROOT, path),
  source: readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m) => m.replace(/[^\n]/g, ' ')),
}));

/** Le littéral d'objet le plus proche qui contient la position. */
const objectAround = (source: string, at: number): { readonly start: number; readonly end: number } => {
  let start = at;
  for (let depth = 0; start > 0; ) {
    start -= 1;
    if (source[start] === '}') depth += 1;
    if (source[start] === '{') {
      if (depth === 0) break;
      depth -= 1;
    }
  }
  let end = start;
  for (let depth = 0; end < source.length; end += 1) {
    if (source[end] === '{') depth += 1;
    if (source[end] === '}') depth -= 1;
    if (depth === 0) break;
  }
  return { start, end };
};

/** Les étalements du PREMIER niveau d'un littéral d'objet. */
const spreadsOf = (literal: string): readonly string[] => {
  const spreads: string[] = [];
  let depth = 0;
  let from = -1;
  for (let i = 0; i < literal.length; i += 1) {
    const closes = /[)\]}]/.test(literal[i]);
    if (depth === 1 && from >= 0 && (literal[i] === ',' || closes)) {
      spreads.push(literal.slice(from, i).trim());
      from = -1;
    }
    if (/[([{]/.test(literal[i])) depth += 1;
    if (closes) depth -= 1;
    if (depth === 1 && from < 0 && literal.startsWith('...', i)) from = i;
  }
  return spreads;
};

const FILTERED = /messageLifetimeOpen\(|withinMessageLifetime\(/;
/** Le littéral porte la clause, ou `withinMessageLifetime(` l'enveloppe. */
const isFiltered = (source: string, start: number, end: number): boolean =>
  FILTERED.test(source.slice(start, end + 1)) || /withinMessageLifetime\(\s*$/.test(source.slice(Math.max(0, start - 40), start));

/** Le littéral que porte le `where` nommé d'un appel : sa dernière déclaration avant lui, suivie d'un nom à l'autre. */
const namedWhere = (source: string, call: string, before: number): string | null => {
  const name = /\{\s*(?:[^{}]*,\s*)?where(?:\s*:\s*(\w+))?\s*[,}]/.exec(call);
  const literalOf = (variable: string, until: number): string | null => {
    const declared = [...source.slice(0, until).matchAll(new RegExp(`(?:const|let) ${variable}(?:\\s*:[^=]+)?\\s*=\\s*`, 'g'))].at(-1);
    if (declared === undefined) return null;
    const at = (declared.index ?? 0) + declared[0].length;
    if (source[at] === '{') return source.slice(at, objectAround(source, at + 1).end + 1);
    const alias = /^(\w+);/.exec(source.slice(at));
    return alias === null ? null : literalOf(alias[1], declared.index ?? 0);
  };
  return name === null ? null : literalOf(name[1] ?? 'where', before);
};

const reads = corpus.flatMap(({ file, source }) => {
  return [...source.matchAll(READ)].map((match) => {
    const start = (match.index ?? 0) + match[0].length - 1;
    const call = callAt(source, start);
    return { file, line: source.slice(0, start).split('\n').length, start, end: start + call.length, call };
  });
});

describe('les lectures de messages vivants', () => {
  it('le balayage voit un corpus substantiel', () => {
    expect(reads.length).toBeGreaterThan(80);
    expect(reads.filter(({ call }) => FILTERED.test(call)).length).toBeGreaterThan(25);
  });

  it('écartent les échus dès qu’elles écartent les supprimés', () => {
    const open = reads.filter(({ call }) => /deletedAt:\s*null/.test(call) && !FILTERED.test(call));
    const byFile = new Map<string, number[]>();
    open.forEach(({ file, line }) => byFile.set(file, [...(byFile.get(file) ?? []), line]));
    const undeclared = [...byFile].filter(([file, lines]) => (DECLARED[file]?.reads ?? 0) !== lines.length).map(([file, lines]) => `${file}:${lines.join(',')}`);
    expect(undeclared).toEqual([]);
  });

  it('aucune déclaration ne survit à la lecture qu’elle excuse', () => {
    const files = new Set(reads.filter(({ call }) => /deletedAt:\s*null/.test(call) && !FILTERED.test(call)).map(({ file }) => file));
    expect(Object.keys(DECLARED).filter((file) => !files.has(file))).toEqual([]);
  });

  it('les clauses construites hors d’un appel aussi', () => {
    const open = corpus.flatMap(({ file, source }) =>
      [...source.matchAll(/deletedAt: null|unsetOrNull\('deletedAt'\)/g)].flatMap((match) => {
        const { start, end } = objectAround(source, match.index ?? 0);
        const literal = source.slice(start, end + 1);
        const isMessageClause = /\b(?:conversationId|pinnedAt|replyToId)\b/.test(literal) && !/\$\w+:|=>|=\s*await|: string;|NO_CONVERSATION/.test(literal);
        const insideRead = /deletedAt:\s*null/.test(literal) && reads.some((read) => read.file === file && read.start <= start && end <= read.end);
        return isMessageClause && !insideRead && !isFiltered(source, start, end) ? [file] : [];
      }),
    );
    const byFile = open.reduce<Record<string, number>>((counts, file) => ({ ...counts, [file]: (counts[file] ?? 0) + 1 }), {});
    expect(byFile).toEqual(Object.fromEntries(Object.entries(DECLARED_CLAUSES).map(([file, { clauses }]) => [file, clauses])));
  });

  it('la clause nommée avant l’appel aussi, quelles que soient ses clés', () => {
    const sourceOf = new Map(corpus.map(({ file, source }) => [file, source]));
    const named = reads.flatMap(({ file, call, start }) => {
      const literal = namedWhere(sourceOf.get(file) ?? '', call, start);
      return literal === null ? [] : [{ file, literal }];
    });
    expect(named.length).toBeGreaterThan(10);
    const open = named.filter(({ literal }) => /deletedAt:\s*null/.test(literal) && !FILTERED.test(literal)).map(({ file }) => file);
    expect([...new Set(open)].sort()).toEqual(Object.keys(DECLARED_NAMED).sort());
  });

  it('aucune ne sert l’échéance sans dire qui la lit : en directe, elle dit quand l’autre a reçu', () => {
    const unread = corpus.filter(({ source }) => /\bservedMessageLifetime\b/.test(source)).map(({ file }) => file);
    expect(unread).toEqual([]);
  });

  it('aucune clause ne perd son `AND` à un étalement voisin qui porterait le sien', () => {
    // Ne passe à côté de la clause que ce dont les clés se LISENT sur place, sans
    // `AND`. Tout le reste se compose par `withinMessageLifetime`, qui cumule : la
    // liste des fragments fautifs, tenue à la main, avait oublié celui de `view=media`.
    const legible = /^\.\.\.(?:unsetOrNull\('\w+'\)|\([^?]+\?\s*(?:\{(?:(?!\.\.\.|\bAND\b)[^])*\}|\{\})\s*:\s*\{\}\s*\))$/;
    const beside = corpus.flatMap(({ file, source }) =>
      [...source.matchAll(/AND: \[\s*messageLifetimeOpen\(/g)].flatMap((match) => {
        const { start, end } = objectAround(source, match.index ?? 0);
        return spreadsOf(source.slice(start, end + 1)).map((spread) => ({ site: `${file}:${source.slice(0, start).split('\n').length}`, spread }));
      }),
    );
    expect(beside.length).toBeGreaterThan(5);
    expect(beside.filter(({ spread }) => !legible.test(spread))).toEqual([]);
  });

  it('le plancher d’historique et la durée de vie se cumulent', () => {
    const floors = new Map([['c1', new Date(0)]]);
    const where = withinMessageLifetime({ deletedAt: null, ...historyFloorClause(['c1'], floors) });
    expect(where.AND).toHaveLength(2);
    expect(where.AND[0]).toEqual({ OR: [{ conversationId: 'c1', createdAt: { gte: new Date(0) } }] });
  });
});
