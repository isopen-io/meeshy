/**
 * « La configuration fantôme ne s'applique pas au Sang » (#25217) — une porte de
 * trace ne peut pas oublier le Sang.
 *
 * Le site unique du lien est `services/traces/bloodBond.ts`, et la passerelle le
 * compose dans `services/traces/traceSharing.ts` (`readerTraceGate`,
 * `nominativeTraceOptOuts…`, `subjectTraceReaches`, `subjectTraceVerdicts`), pour la frappe dans
 * `socketio/typingBloodAudience.ts` (`bloodTypingRooms`, #25240), et pour une
 * trace dont l'audience nominale est la room d'une conversation (présence dans
 * la conversation, média consulté en direct) dans
 * `services/traces/conversationBloodReaders.ts`. Une entrée
 * composée n'est reconnue que si le module qui la DÉFINIT lit le lien : la liste
 * ne peut pas certifier un nom creux. Une porte qui lit la loi
 * BRUTE — les réglages seuls — sans jamais consulter le lien retient la trace
 * entre deux Sangs : le défaut que la directive ferme.
 *
 * Ce cliquet rougit sur toute source de production qui emploie un identifiant
 * brut de la loi de trace sans référencer aussi une entrée liée au Sang. Les
 * portes que ce lot n'a pas converties sont gelées avec leur raison
 * (`DETTE_SANG`) : une entrée qui ne lit plus la loi brute, ou qui a gagné son
 * Sang, rougit à son tour — l'inventaire ne garde que ce qui est vrai.
 *
 * Une entrée liée au Sang compte quand le fichier l'APPELLE : un import ou un
 * nom cité sans appel ne certifie rien.
 *
 * Sa limite est écrite : il juge la PRÉSENCE d'un appel à une entrée liée au
 * Sang dans le fichier, pas qu'il gouverne chaque lecture brute de ce fichier.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC = join(__dirname, '..', '..');

const SITES_DE_LA_LOI = new Set(['services/traces/traceSharing.ts', 'services/traces/bloodBond.ts']);

const RAW = [
  /import\s*(?:type\s*)?\{[^}]*\bsharesTrace\b[^}]*\}\s*from\s*['"]@meeshy\/shared\/utils\/trace-visibility['"]/,
  /\btraceSharingOf\s*\(/,
  /\btraceSharingByKind\s*\(/,
  /\btraceVerdictsOf\s*\(/,
  /\busersWithholdingTrace\s*\(/,
  /\bpartySharesTrace\s*\(/,
  /\breadersWithholdingTrace\s*\(/,
  /\bshouldShowTypingIndicator\s*\(/,
  /\bshouldShowOnlineStatus\s*\(/,
  /\bshouldShareTrace\s*\(/,
];

const BLOOD_ENTRIES = [
  'readerTraceGate',
  'nominativeTraceOptOuts',
  'nominativeTraceOptOutsByKind',
  'subjectTraceReaches',
  'subjectTraceVerdicts',
  'readersBloodBondedTo',
  'bloodTypingRooms',
  'conversationBloodReaders',
] as const;

const BLOOD = new RegExp(`\\b(?:bloodBondedAmong|${BLOOD_ENTRIES.join('|')})\\s*(?:\\?\\.\\s*)?\\(`);

const DETTE_SANG: Readonly<Record<string, string>> = {
  'routes/me/preferences/preference-registry.ts':
    "le réglage de la personne ELLE-MÊME, lu avant et après son écriture (#26334) : il dit si elle bascule en fantôme, il ne retient aucune trace envers personne",
  'socketio/autoDeliveryReceipt.ts':
    "accusé AUTOMATIQUE de remise d'un destinataire en ligne : il décide si l'accusé s'ÉCRIT, avant toute diffusion, et la diffusion qui suit passe par `broadcastReadStatus` qui sert le Sang",
  'routes/conversations/shared-translations.ts':
    "traductions partagées : la lecture du lecteur décide d'un marquage de lecture, pas d'un accusé servi à un tiers (fichier au budget)",
  'services/messaging/afterReadEarlyBurnGate.ts':
    "combustion anticipée d'un message lu par tous : la loi juge si la lecture de CHACUN est partagée pour brûler tôt ; le Sang n'y change rien au fait de brûler, décision à instruire",
};

const isTestPath = (path: string) => /__tests__|\.test\.ts$|\.spec\.ts$/.test(path);

function productionSources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return isTestPath(path) || name === 'node_modules' ? [] : productionSources(path);
    return path.endsWith('.ts') && !path.endsWith('.d.ts') && !isTestPath(path) ? [path] : [];
  });
}

const withoutComments = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

export type TraceDoorVerdict = 'hors-sujet' | 'sang' | 'brute';

export function traceDoorVerdict(source: string): TraceDoorVerdict {
  const code = withoutComments(source);
  if (!RAW.some((pattern) => pattern.test(code))) return 'hors-sujet';
  return BLOOD.test(code) ? 'sang' : 'brute';
}

describe('une porte de trace consulte le Sang (#25217)', () => {
  const files = productionSources(SRC).map((path) => relative(SRC, path).split('\\').join('/'));
  const verdicts = new Map(files.map((path) => [path, traceDoorVerdict(readFileSync(join(SRC, path), 'utf8'))]));

  it('le balayage voit un corpus substantiel et des portes de trace (non-vacuité)', () => {
    expect(files.length).toBeGreaterThan(500);
    [
      'routes/social/events.ts',
      'socketio/broadcastReadStatus.ts',
      'services/PrivacyPreferencesService.ts',
      'socketio/handlers/StatusHandler.ts',
      'socketio/handlers/conversationViewingAudience.ts',
      'routes/messages-writes.ts',
      'services/messaging/messageLifetime.ts',
    ].forEach((door) =>
      expect(verdicts.get(door)).toBe('sang'),
    );
  });

  it('le discriminant reconnaît une porte brute, une porte qui sert le Sang, et ignore les commentaires', () => {
    expect(traceDoorVerdict("import { sharesTrace } from '@meeshy/shared/utils/trace-visibility';\nsharesTrace(a, 'read');")).toBe('brute');
    expect(traceDoorVerdict('const s = await partySharesTrace(prisma, party, kind);')).toBe('brute');
    expect(traceDoorVerdict('await visibility.readersWithholdingTrace(readers, kind);')).toBe('brute');
    expect(
      traceDoorVerdict('await partySharesTrace(prisma, party, kind);\nawait subjectTraceReaches(prisma, a, [b], kind);'),
    ).toBe('sang');
    expect(traceDoorVerdict('// partySharesTrace(prisma, party, kind)\n/* traceSharingOf(p, ids, k) */')).toBe('hors-sujet');
    expect(traceDoorVerdict('const show = await privacy.shouldShowTypingIndicator(userId, false);')).toBe('brute');
    expect(traceDoorVerdict('const announces = await privacy.shouldShowOnlineStatus(userId, false);')).toBe('brute');
    expect(
      traceDoorVerdict('await privacy.shouldShowOnlineStatus(userId, false);\nawait conversationBloodReaders(prisma, input);'),
    ).toBe('sang');
    expect(
      traceDoorVerdict('const show = await privacy.shouldShowTypingIndicator(userId, false);\nawait bloodTypingRooms(prisma, input);'),
    ).toBe('sang');
    expect(
      traceDoorVerdict(
        "import { conversationBloodReaders } from './conversationBloodReaders';\nawait privacy.shouldShowOnlineStatus(userId, false);",
      ),
    ).toBe('brute');
    expect(traceDoorVerdict('await partySharesTrace(prisma, party, kind);\nconst gate = conversationBloodReaders;')).toBe('brute');
    expect(
      traceDoorVerdict('await partySharesTrace(prisma, party, kind);\nawait visibility.readersBloodBondedTo?.(actor, others);'),
    ).toBe('sang');
    expect(
      traceDoorVerdict('await partySharesTrace(prisma, party, kind);\ntype Port = { readersBloodBondedTo?(a: string): void };'),
    ).toBe('brute');
  });

  it('chaque entrée composée du Sang est définie dans un module qui lit le lien (#25240)', () => {
    const definers = (name: string) => {
      const definition = new RegExp(`(?:\\bfunction\\s+${name}\\b|\\basync\\s+${name}\\s*\\()`);
      return files.filter((path) => definition.test(withoutComments(readFileSync(join(SRC, path), 'utf8'))));
    };
    BLOOD_ENTRIES.forEach((name) => {
      const sites = definers(name);
      expect({ name, definers: sites.length }).toEqual({ name, definers: 1 });
      expect({ name, readsTheBond: /\bbloodBondedAmong\b/.test(withoutComments(readFileSync(join(SRC, sites[0]), 'utf8'))) }).toEqual({
        name,
        readsTheBond: true,
      });
    });
  });

  it('aucune porte de production ne lit la loi brute sans consulter le Sang, hors dette déclarée', () => {
    const brutes = [...verdicts.entries()]
      .filter(([path, verdict]) => verdict === 'brute' && !SITES_DE_LA_LOI.has(path))
      .map(([path]) => path)
      .sort();
    expect(brutes).toEqual(Object.keys(DETTE_SANG).sort());
  });

  it('chaque dette nomme une porte qui existe et porte une raison', () => {
    Object.entries(DETTE_SANG).forEach(([path, why]) => {
      expect(verdicts.has(path)).toBe(true);
      expect(why.length).toBeGreaterThan(40);
    });
  });
});
