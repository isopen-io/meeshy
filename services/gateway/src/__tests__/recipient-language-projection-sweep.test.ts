/**
 * Le CLIQUET de #4642 — plus aucun appelant de la descente de CADRAGE n'est
 * alimenté par une projection ÉTROITE.
 *
 * `AuthService.resendVerificationEmail` importait la SSOT, l'appelait
 * correctement, et chargeait `systemLanguage` SEUL : les trois autres rangs
 * arrivaient `undefined`, donc « non réglés », donc le repli `'fr'` pour tout
 * lecteur dont la langue applicative vit ailleurs qu'au rang 1. **Un balayage
 * qui cherche le nom du helper rend ce site conforme.** Un site converti à
 * moitié — l'appel adopté, la projection gardée — y est indiscernable d'un site
 * juste ; c'est exactement ce qui a produit ce défaut.
 *
 * Ce cliquet porte donc sur le COUPLE `select` / appel. Sa mécanique et ses
 * limites sont documentées dans `recipient-language-projection-sweep.ts`.
 *
 * Cinq choses se prouvent ici, et aucune n'est décorative :
 *
 * 1. **L'inventaire des projections étroites est VIDE** — il n'y a pas de
 *    descente à moitié alimentée qu'une raison écrite justifierait de garder.
 * 2. **L'inventaire des chaînes non remontées est VIDE** — une chaîne qu'on ne
 *    sait pas suivre rend `non-resolue`, jamais `complete` : le balayage se
 *    trompe du côté qui accuse, et un site qu'il ne sait pas lire doit être
 *    OUVERT ou EXEMPTÉ avec sa raison, jamais laissé dans le silence.
 * 3. **Le balayage n'est pas VACUEUX** — un balayage qui ne trouve aucun appel
 *    passerait au vert pour la pire des raisons (§ « un témoin qui ne peut pas
 *    tomber n'est pas un témoin »). La borne NOMME les douze fichiers
 *    appelants mesurés sur `dev` le 2026-09-01, et leurs 22 appels.
 * 4. **Il TOMBE sous la mutation qu'il nomme** — un site conforme RÉEL dont on
 *    retire `...RECIPIENT_LANG_SELECT` est nommé, avec les trois colonnes
 *    perdues. La mutation s'applique à une COPIE verbatim dans un répertoire
 *    temporaire : le fichier de production n'est pas touché, et la preuve reste
 *    rejouable plutôt que d'être une phrase dans un journal.
 * 5. **L'exemption PORTE quelque chose** — retirée, le balayage nomme le
 *    fichier qu'elle couvre, et pour la raison qu'elle écrit.
 *
 * @jest-environment node
 */

import { describe, it, expect, afterAll } from '@jest/globals';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import {
  balayerAppelsDeCadrage,
  chainesNonRemontees,
  projectionsEtroites,
  COLONNES_DU_PRISME,
  EXEMPTIONS,
} from './recipient-language-projection-sweep';

const SRC = join(__dirname, '..');

/** Les douze fichiers de production qui APPELLENT, mesurés le 2026-12-25 : `MagicLinkService` n'écrit plus d'e-mail (#26481). */
const APPELANTS_CONNUS = [
  'jobs/broadcast-inapp-sender.ts',
  'jobs/broadcast-sender.ts',
  'jobs/notification-digest.ts',
  'routes/invitations.ts',
  'routes/me/delete-account.ts',
  'routes/users/contact-change.ts',
  'routes/users/contact-changes.ts',
  'services/AuthService.ts',
  // #23314 — le rappel hebdomadaire est sorti de `MaintenanceService` (budget de
  // taille), et la descente de cadrage avec lui ; `MaintenanceService` n'appelle
  // plus le cadrage du tout. Le compte d'appelants ne change pas.
  'services/accountDeletionReminders.ts',
  'services/PasswordResetService.ts',
  'services/messaging/MessagingService.ts',
  'services/notifications/NotificationService.ts',
];

/** 22 appels sur ces douze fichiers — un fichier peut en porter jusqu'à trois. */
const APPELS_CONNUS = 22;

const bacs: string[] = [];

const bacAvec = (fichiers: Readonly<Record<string, string>>): string => {
  const racine = mkdtempSync(join(tmpdir(), 'recipient-lang-'));
  bacs.push(racine);
  for (const [nom, contenu] of Object.entries(fichiers)) {
    const chemin = join(racine, nom);
    mkdirSync(join(chemin, '..'), { recursive: true });
    writeFileSync(chemin, contenu, 'utf8');
  }
  return racine;
};

/** La SSOT, réduite à ce que la résolution d'un étalement en lit. */
const SSOT_MINIMALE = [
  'export const RECIPIENT_LANG_SELECT = {',
  ...COLONNES_DU_PRISME.map((c) => `  ${c}: true,`),
  '} as const;',
].join('\n');

afterAll(() => {
  for (const bac of bacs) rmSync(bac, { recursive: true, force: true });
});

describe('balayage : tout appelant du cadrage charge les quatre colonnes (#4642)', () => {
  it('voit bien les sources du gateway — un balayage aveugle passerait au vert', () => {
    expect(balayerAppelsDeCadrage(SRC).length).toBeGreaterThanOrEqual(APPELS_CONNUS);
  });

  it('trouve les douze fichiers APPELANTS connus — la borne de non-vacuité', () => {
    const appelants = new Set(balayerAppelsDeCadrage(SRC).map((appel) => appel.fichier));

    for (const connu of APPELANTS_CONNUS) {
      expect([...appelants]).toContain(connu);
    }
  });

  it("n'a AUCUN appel alimenté par une projection étroite", () => {
    expect(projectionsEtroites(SRC)).toEqual([]);
  });

  it("n'a AUCUNE chaîne qu'il ne sache remonter — le silence n'est pas un verdict", () => {
    expect(chainesNonRemontees(SRC)).toEqual([]);
  });

  it('TOMBE quand on retire `...RECIPIENT_LANG_SELECT` d’un site conforme RÉEL', () => {
    const conforme = readFileSync(join(SRC, 'routes/invitations.ts'), 'utf8');
    expect(conforme).toContain('...RECIPIENT_LANG_SELECT');

    const sain = bacAvec({
      'routes/invitations.ts': conforme,
      'utils/recipient-language.ts': SSOT_MINIMALE,
    });
    expect(projectionsEtroites(sain)).toEqual([]);

    const mutant = bacAvec({
      'routes/invitations.ts': conforme.replace(/\.\.\.RECIPIENT_LANG_SELECT/g, 'systemLanguage: true'),
      'utils/recipient-language.ts': SSOT_MINIMALE,
    });

    expect(projectionsEtroites(mutant)).toEqual([
      'routes/invitations.ts — recipientLanguage(user) sans regionalLanguage, customDestinationLanguage, deviceLocale',
    ]);
  });

  it('lit aussi une requête faite DANS une transaction (`tx.`), et y TOMBE pareil', () => {
    const site = (projection: string) => bacAvec({
      'services/avis.ts': `import { recipientLanguage } from '../utils/recipient-language';
export const langue = async (tx: Tx, id: string) => {
  const holder = await tx.user.findUnique({ where: { id }, select: { id: true, ${projection} } });
  return recipientLanguage(holder, 'fr');
};
`,
      'utils/recipient-language.ts': SSOT_MINIMALE,
    });

    expect(chainesNonRemontees(site('...RECIPIENT_LANG_SELECT'))).toEqual([]);
    expect(projectionsEtroites(site('...RECIPIENT_LANG_SELECT'))).toEqual([]);
    expect(projectionsEtroites(site('systemLanguage: true'))).toEqual([
      'services/avis.ts — recipientLanguage(holder) sans regionalLanguage, customDestinationLanguage, deviceLocale',
    ]);
  });

  it("l'exemption de la SSOT PORTE quelque chose — retirée, le balayage la nomme", () => {
    expect(Object.keys(EXEMPTIONS)).toEqual([
      'utils/recipient-language.ts',
      'services/linkUnfurl/page.ts',
      'services/auth/new-session-email.ts',
    ]);

    const sansExemption = balayerAppelsDeCadrage(SRC, {}).filter(
      (appel) => appel.fichier === 'utils/recipient-language.ts',
    );

    // La raison écrite dans l'exemption est exactement ce que le balayage
    // constate : les receveurs y sont les PARAMÈTRES de la SSOT, dont la
    // projection appartient à ses appelants.
    expect(sansExemption.length).toBeGreaterThan(0);
    expect(sansExemption.every((appel) => appel.verdict === 'non-resolue')).toBe(true);
    expect(chainesNonRemontees(SRC, {})).not.toEqual([]);
  });
});

describe("l'exemption de l'aperçu d'un lien PORTE quelque chose, et sa raison se vérifie", () => {
  it('retirée, le balayage nomme l’appel de `services/linkUnfurl/page.ts` comme non remonté', () => {
    const sansExemption = balayerAppelsDeCadrage(SRC, {}).filter(
      (appel) => appel.fichier === 'services/linkUnfurl/page.ts',
    );
    expect(sansExemption.length).toBeGreaterThan(0);
    expect(sansExemption.every((appel) => appel.verdict === 'non-resolue')).toBe(true);
  });

  it('la requête de la source étale les quatre colonnes sous `creator`', () => {
    const page = readFileSync(join(SRC, 'services/linkUnfurl/page.ts'), 'utf8');
    expect(page).toMatch(/creator:\s*\{\s*select:\s*\{[^}]*\.\.\.RECIPIENT_LANG_SELECT/);
    expect(page).toMatch(/select:\s*linkUnfurlSelect/);
  });
});

describe("l'exemption de l'alerte de nouvelle session PORTE quelque chose, et sa raison se vérifie", () => {
  it('retirée, le balayage nomme l’appel de `services/auth/new-session-email.ts` comme non remonté', () => {
    const sansExemption = balayerAppelsDeCadrage(SRC, {}).filter(
      (appel) => appel.fichier === 'services/auth/new-session-email.ts',
    );
    expect(sansExemption.length).toBeGreaterThan(0);
    expect(sansExemption.every((appel) => appel.verdict === 'non-resolue')).toBe(true);
  });

  it('la requête étale bien les quatre colonnes, à côté de `email`/`username`', () => {
    const fichier = readFileSync(join(SRC, 'services/auth/new-session-email.ts'), 'utf8');
    expect(fichier).toMatch(/select:\s*\{\s*email:\s*true,\s*username:\s*true,\s*\.\.\.RECIPIENT_LANG_SELECT/);
  });
});

describe('ce que la remontée sait suivre, et ce qu’elle refuse de deviner', () => {
  it('suit un étalement, une relation, une itération et un paramètre local', () => {
    const racine = bacAvec({
      'utils/recipient-language.ts': SSOT_MINIMALE,
      'etalement.ts': [
        "import { RECIPIENT_LANG_SELECT, recipientLanguage } from './utils/recipient-language';",
        'export async function a(prisma) {',
        '  const user = await prisma.user.findUnique({ where: { id }, select: { id: true, ...RECIPIENT_LANG_SELECT } });',
        "  return recipientLanguage(user, 'fr');",
        '}',
      ].join('\n'),
      'relation.ts': [
        "import { RECIPIENT_LANG_SELECT, recipientLanguage } from './utils/recipient-language';",
        'export async function b(prisma) {',
        '  const jeton = await prisma.token.findUnique({ where: { h }, include: { user: { select: { id: true, ...RECIPIENT_LANG_SELECT } } } });',
        '  const user = jeton.user;',
        "  return recipientLanguage(user, 'fr');",
        '}',
      ].join('\n'),
      'iteration.ts': [
        "import { RECIPIENT_LANG_SELECT, recipientLanguage } from './utils/recipient-language';",
        'export async function c(prisma) {',
        '  const users = await prisma.user.findMany({ select: { id: true, ...RECIPIENT_LANG_SELECT } });',
        '  for (const user of users) {',
        "    envoyer(recipientLanguage(user, 'fr'));",
        '  }',
        '}',
      ].join('\n'),
      'parametre.ts': [
        "import { RECIPIENT_LANG_SELECT, recipientLanguage } from './utils/recipient-language';",
        'const envoyer = (destinataire) => {',
        "  return recipientLanguage(destinataire, 'fr');",
        '};',
        'export async function d(prisma) {',
        '  const user = await prisma.user.findFirst({ select: { ...RECIPIENT_LANG_SELECT } });',
        '  return envoyer(user);',
        '}',
      ].join('\n'),
    });

    expect(balayerAppelsDeCadrage(racine).map((a) => [a.fichier, a.verdict])).toEqual([
      ['etalement.ts', 'complete'],
      ['iteration.ts', 'complete'],
      ['parametre.ts', 'complete'],
      ['relation.ts', 'complete'],
    ]);
  });

  it('suit la boucle bornée des éventails, et accuse une projection étroite à travers elle', () => {
    const eventail = (select: string) => bacAvec({
      'utils/recipient-language.ts': SSOT_MINIMALE,
      'eventail.ts': [
        "import { RECIPIENT_LANG_SELECT, recipientLanguage } from './utils/recipient-language';",
        'export async function f(prisma) {',
        `  const readers = await prisma.user.findMany({ select: { id: true, ${select} } });`,
        "  await mapFanOut(readers, async (reader) => envoyer(recipientLanguage(reader, 'fr')));",
        '}',
      ].join('\n'),
    });

    expect(balayerAppelsDeCadrage(eventail('...RECIPIENT_LANG_SELECT')).map((a) => a.verdict)).toEqual(['complete']);
    expect(projectionsEtroites(eventail('systemLanguage: true'))).toEqual([
      'eventail.ts — recipientLanguage(reader) sans regionalLanguage, customDestinationLanguage, deviceLocale',
    ]);
  });

  it('suit un RESTE de destructuration — et REFUSE celui qui retire une colonne du prisme', () => {
    // La forme du dépôt : `PasswordResetService` écarte le hash du mot de passe
    // d'une ligne chargée avec la projection complète. Le reste garde les quatre
    // colonnes, donc la chaîne se remonte (#6676).
    const garde = bacAvec({
      'utils/recipient-language.ts': SSOT_MINIMALE,
      'reste-sain.ts': [
        "import { RECIPIENT_LANG_SELECT, recipientLanguage } from './utils/recipient-language';",
        'export async function g(prisma) {',
        '  const account = await prisma.user.findFirst({ select: { id: true, password: true, ...RECIPIENT_LANG_SELECT } });',
        '  const { password, ...user } = account;',
        "  return recipientLanguage(user, 'en');",
        '}',
      ].join('\n'),
    });
    expect(balayerAppelsDeCadrage(garde).map((a) => a.verdict)).toEqual(['complete']);
    expect(chainesNonRemontees(garde)).toEqual([]);

    // Et le sens qui compte : un reste qui ÉCARTE une colonne de langue l'a
    // perdue pour de bon. Le verdict accuse, il ne remonte pas à la source.
    const perdante = bacAvec({
      'utils/recipient-language.ts': SSOT_MINIMALE,
      'reste-perdant.ts': [
        "import { RECIPIENT_LANG_SELECT, recipientLanguage } from './utils/recipient-language';",
        'export async function h(prisma) {',
        '  const account = await prisma.user.findFirst({ select: { id: true, ...RECIPIENT_LANG_SELECT } });',
        '  const { systemLanguage, ...user } = account;',
        "  return recipientLanguage(user, 'en');",
        '}',
      ].join('\n'),
    });
    expect(balayerAppelsDeCadrage(perdante).map((a) => a.verdict)).toEqual(['non-resolue']);
    expect(chainesNonRemontees(perdante)).toEqual([
      'reste-perdant.ts — recipientLanguage(user) : le reste retire `systemLanguage`',
    ]);
  });

  it('traverse une lecture REJOUÉE (`readAgain`) — et accuse sa projection étroite', () => {
    const envoi = (select: string) => bacAvec({
      'utils/recipient-language.ts': SSOT_MINIMALE,
      'rejouee.ts': [
        "import { RECIPIENT_LANG_SELECT, recipientLanguage } from './utils/recipient-language';",
        'export async function diffuser(prisma, page) {',
        `  const users = await readAgain(() => prisma.user.findMany({ ...page, select: { id: true, ${select} } }), [0]);`,
        "  for (const user of users) envoyer(recipientLanguage(user, 'fr'));",
        '}',
      ].join('\n'),
    });

    expect(balayerAppelsDeCadrage(envoi('...RECIPIENT_LANG_SELECT')).map((a) => a.verdict)).toEqual(['complete']);
    expect(projectionsEtroites(envoi('systemLanguage: true'))).toEqual([
      'rejouee.ts — recipientLanguage(user) sans regionalLanguage, customDestinationLanguage, deviceLocale',
    ]);
  });

  it('suit le rappel d’une chaîne de tableau et un élément de `Promise.all` — et accuse leur projection étroite', () => {
    // La forme de `services/notifications/contact-joined.ts` (#8105) : trois
    // lectures en parallèle, puis `rows.filter(…).map((user) => …)`. Le
    // paramètre du rappel EST un élément du tableau à la racine de la chaîne,
    // et cet élément est la ligne que la requête a chargée à SON rang.
    const source = (projection: string) =>
      [
        "import { RECIPIENT_LANG_SELECT, recipientLanguage } from './utils/recipient-language';",
        'export async function f(prisma) {',
        '  const [amis, lignes] = await Promise.all([',
        '    prisma.friend.findMany({ select: { id: true } }),',
        `    prisma.user.findMany({ select: { id: true, isActive: true, ${projection} } }),`,
        '  ]);',
        '  return lignes',
        '    .filter((user) => user.isActive && !amis.includes(user.id))',
        "    .map((user) => ({ id: user.id, lang: recipientLanguage(user, 'fr') }));",
        '}',
      ].join('\n');

    const saine = bacAvec({
      'utils/recipient-language.ts': SSOT_MINIMALE,
      'rappel.ts': source('...RECIPIENT_LANG_SELECT'),
    });
    expect(balayerAppelsDeCadrage(saine).map((a) => a.verdict)).toEqual(['complete']);
    expect(chainesNonRemontees(saine)).toEqual([]);

    const etroite = bacAvec({
      'utils/recipient-language.ts': SSOT_MINIMALE,
      'rappel.ts': source('systemLanguage: true'),
    });
    expect(projectionsEtroites(etroite)).toEqual([
      'rappel.ts — recipientLanguage(user) sans regionalLanguage, customDestinationLanguage, deviceLocale',
    ]);
  });

  it('rend `complete` une lecture SANS select — Prisma y sert tous les scalaires', () => {
    const racine = bacAvec({
      'nu.ts': [
        "import { recipientLanguage } from './utils/recipient-language';",
        'export async function e(prisma) {',
        '  const user = await prisma.user.findUnique({ where: { id } });',
        "  return recipientLanguage(user, 'fr');",
        '}',
      ].join('\n'),
    });

    expect(balayerAppelsDeCadrage(racine).map((a) => a.verdict)).toEqual(['complete']);
  });

  it('nomme la PIRE des projections quand une fonction locale est appelée deux fois', () => {
    // Une fonction servie une fois depuis une projection complète et une fois
    // depuis une projection étroite sert la moitié de ses destinataires dans la
    // mauvaise langue : le verdict est celui du pire appel, jamais du meilleur.
    const racine = bacAvec({
      'utils/recipient-language.ts': SSOT_MINIMALE,
      'deux-appels.ts': [
        "import { RECIPIENT_LANG_SELECT, recipientLanguage } from './utils/recipient-language';",
        'const envoyer = (destinataire) => recipientLanguage(destinataire, "fr");',
        'export async function f(prisma) {',
        '  const complet = await prisma.user.findFirst({ select: { ...RECIPIENT_LANG_SELECT } });',
        '  envoyer(complet);',
        '  const etroit = await prisma.user.findFirst({ select: { systemLanguage: true } });',
        '  envoyer(etroit);',
        '}',
      ].join('\n'),
    });

    expect(projectionsEtroites(racine)).toEqual([
      'deux-appels.ts — recipientLanguage(destinataire) sans regionalLanguage, customDestinationLanguage, deviceLocale',
    ]);
  });

  it('refuse de conclure sur une chaîne qu’il ne sait pas remonter', () => {
    const racine = bacAvec({
      'opaque.ts': [
        "import { recipientLanguage } from './utils/recipient-language';",
        'export async function g(charger) {',
        '  const user = charger(id);',
        "  return recipientLanguage(user, 'fr');",
        '}',
      ].join('\n'),
    });

    expect(balayerAppelsDeCadrage(racine).map((a) => a.verdict)).toEqual(['non-resolue']);
    expect(chainesNonRemontees(racine)).toHaveLength(1);
  });

  it("ne se laisse pas déclarer conforme par le seul NOM d'une constante de projection", () => {
    // Le piège exact que ce balayage doit refuser : une jumelle privée du
    // `select` partagé, à qui il manque une colonne. Reconnaître le NOM
    // `RECIPIENT_LANG_SELECT` comme valant quatre colonnes referait le piège du
    // helper un cran plus bas — un NOM qui atteste à la place d'une donnée.
    const racine = bacAvec({
      'jumelle.ts': [
        "import { recipientLanguage } from './utils/recipient-language';",
        'const RECIPIENT_LANG_SELECT = { systemLanguage: true, regionalLanguage: true };',
        'export async function h(prisma) {',
        '  const user = await prisma.user.findFirst({ select: { ...RECIPIENT_LANG_SELECT } });',
        "  return recipientLanguage(user, 'fr');",
        '}',
      ].join('\n'),
    });

    expect(projectionsEtroites(racine)).toEqual([
      'jumelle.ts — recipientLanguage(user) sans customDestinationLanguage, deviceLocale',
    ]);
  });
});
