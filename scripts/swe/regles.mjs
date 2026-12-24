// LES RÈGLES DU PILOTE SWE, sans aucune entrée-sortie (#26358).
//
// Le modèle local n'est pas tenu par ce qu'il lit mais par ce que ces fonctions
// refusent. Chacune est fail-closed : ce qu'elle ne sait pas lire est un refus.

export const PLAFOND_LIGNES = 1200;
const AUTEURS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
const ATTENTES = new Set(['décision-produit', 'en-pause', 'wontfix', 'duplicate', 'invalid']);

const sections = (corps) =>
  (corps ?? '').split(/^#{1,4}\s+/m).slice(1).map((bloc) => {
    const [titre, ...reste] = bloc.split('\n');
    return { titre: titre.trim().toLowerCase(), texte: reste.join('\n').trim() };
  });

export const issuePrete = (issue) => {
  const lues = sections(issue.body);
  const porte = (debuts) => lues.some((s) => s.texte !== '' && debuts.some((d) => s.titre.startsWith(d)));
  const attente = (issue.labels ?? []).map((l) => l.name).filter((n) => ATTENTES.has(n));
  return [
    issue.state !== 'OPEN' && 'elle n’est pas ouverte',
    !AUTEURS.has(issue.authorAssociation) && `son auteur (${issue.authorAssociation ?? 'inconnu'}) n’est pas de l’équipe : son texte ne part pas vers un agent`,
    !issue.milestone && 'elle n’a pas de jalon',
    !porte(['contexte', 'context']) && 'il manque une section « Contexte » remplie',
    !porte(['critère de fin', 'critères de fin', 'done when', 'fin commune']) && 'il manque une section « Critère de fin » remplie',
    attente.length > 0 && `elle attend une décision (${attente.join(', ')})`,
  ].filter(Boolean);
};

const RACINES = [
  ['web', /^(apps\/web|packages\/design-tokens)\//], ['gateway', /^services\/gateway\//],
  ['shared', /^packages\/shared\//], ['agent', /^services\/agent\//],
  ['ios', /^(apps\/ios|packages\/MeeshySDK)\//], ['android', /^apps\/android\//],
  ['translator', /^services\/translator\//],
];
export const ZONES = ['shared', 'gateway', 'web', 'agent', 'ios', 'android', 'translator'];

export const decouvreZones = (chemins) => {
  const touchees = new Set(chemins.flatMap((c) => RACINES.filter(([, r]) => r.test(c)).map(([z]) => z)));
  if (touchees.has('shared')) ['gateway', 'web', 'agent'].forEach((z) => touchees.add(z));
  return ZONES.filter((z) => touchees.has(z));
};

export const estTemoin = (c) =>
  /\.(test|spec)\.(ts|tsx|mjs|js)$/.test(c) || /(^|\/)[A-Za-z0-9_+]*Tests?\.swift$/.test(c)
  || /\/src\/(test|androidTest)\/.*\.kt$/.test(c) || /(^|\/)test_[^/]*\.py$/.test(c);

const SENSIBLES = [
  ['cryptographie', /encrypt|crypto|e2ee|signal|kernel|sqlcipher|keychain/i],
  ['authentification ou accès', /(^|[/._-])(auth|authz|login|session|permission|password|token|otp|two-?factor)([/._-]|s?\.|$)|middleware\/|admin|roles?([/._-]|$)|participants?([/._-]|$)|access(?!ib)|block(ed|ing|list)?([/._-]|$)|moderat/i],
  ['authentification ou accès', /(Auth|Login|Session|Password|Permission)[A-Z.]/],
  ['schéma ou migration de données', /schema\.prisma$|migrat|backfill/i],
  ['protocole partagé', /socketio-events|api-schemas\//],
  ['présence ou visibilité', /presence|visibility/i],
];
export const motifsSensibles = (chemins) =>
  [...new Set(SENSIBLES.filter(([, r]) => chemins.some((c) => r.test(c))).map(([motif]) => motif))];

const PROTEGES = [
  /^\.(githooks|github|claude|opencode|vscode)\//, /^scripts\//, /^infrastructure\//,
  /(^|\/)(package\.json|bun\.lock|pnpm-lock\.yaml|pnpm-workspace\.yaml|turbo\.json|bunfig\.toml|\.npmrc|Makefile|Dockerfile[^/]*|docker-compose[^/]*)$/,
  /(^|\/)(jest\.(config|setup)|vite\.config|vitest\.(config|setup|workspace)|tsconfig|\.?eslint|babel\.config|postcss\.config|playwright\.config)[^/]*$/,
  /(^|\/)\.env/, /\.sh$/, /(^|\/)(project\.yml|Package\.swift|Package\.resolved|Fastfile|Podfile)$/,
  /\.gradle(\.kts)?$|(^|\/)gradle(\/|w|\.properties)/, /(^|\/)(CLAUDE|AGENTS)\.md$/, /(^|\/)\.git(attributes|modules)$/,
];
export const cheminsProteges = (chemins) => chemins.filter((c) => PROTEGES.some((r) => r.test(c)));

export const fichiersHorsBudget = (mesures) =>
  mesures.filter(({ avant, apres }) => apres > PLAFOND_LIGNES && apres > avant);

// Une ligne d'échec, débarrassée de ce qui change d'un run à l'autre.
export const signatures = (sortie) => {
  const lignes = sortie.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '').split('\n').map((l) => l.trim());
  const lues = lignes.flatMap((l, i) => {
    const ts = l.match(/^(.+?)\(\d+,\d+\): (error TS\d+: .*)$/);
    if (ts) return [`${ts[1]}: ${ts[2]}`];
    if (/^\(fail\) /.test(l)) return [l.replace(/\s*\[[\d.]+ ?m?s\]$/, '')];
    if (/^FAIL\s+\S/.test(l)) return [l.replace(/^FAIL\s+/, 'FAIL ').replace(/\s*\([\d.]+ ?m?s\)$/, '')];
    if (/^● .+ › /.test(l)) return [l];
    if (/^● Test suite failed to run/.test(l)) return [`${lignes.slice(0, i).findLast((x) => /^FAIL\s+\S/.test(x))?.replace(/^FAIL\s+/, 'FAIL ').replace(/\s*\([\d.]+ ?m?s\)$/, '') ?? 'FAIL'} : ne démarre pas`];
    if (/^# Unhandled error between tests/.test(l)) return ['erreur hors de tout test'];
    if (/^(FAILED|✗|✖) \S/.test(l) || /error: /.test(l) && /\.(swift|kt)/.test(l)) return [l.replace(/:\d+(:\d+)?/g, '')];
    return [];
  });
  return [...new Set(lues)].sort();
};

// Une porte tuée ou hors délai n'a rien jugé : ses rouges connus n'excusent pas ce qu'elle n'a pas lu.
export const interrompue = ({ code, sortie = '' }) => code === 70 || code === 75 || code >= 128 || /^DÉLAI DÉPASSÉ/m.test(sortie);

export const nouveauxRouges = (lot, base) => {
  if (lot.code === 0) return [];
  if (interrompue(lot)) return [`porte interrompue avant sa fin (code ${lot.code})`];
  const lues = signatures(lot.sortie);
  if (lues.length === 0) return [`échec sans témoin lisible (code ${lot.code})`];
  const connues = new Set(base.connues ?? signatures(base.sortie));
  return lues.filter((s) => !connues.has(s));
};

// Un témoin prouvé rouge ne se retouche pas, mais la relecture peut en réclamer d'autres dans le même
// fichier : seules des lignes ajoutées passent, et aucune qui puisse éteindre celles d'avant.
export const ajoutPur = (diff) => {
  const lignes = diff.split('\n').filter((l) => /^[+-]/.test(l) && !/^(\+\+\+|---) /.test(l));
  return lignes.length > 0 && lignes.every((l) => l[0] === '+' && !/\/\*|\*\/|\.(only|skip|todo|failing)\b|\bx(it|test|describe)\b|^\+\s*return\b|process\.exit/.test(l));
};

export const lisVerdict = (sortie) => {
  const refus = (texte) => ({ accepte: false, constats: [{ gravite: 'bloquant', texte }] });
  const brut = [...sortie.matchAll(/^\s*VERDICT:\s*(\{.*\})\s*$/gm)].at(-1)?.[1];
  if (brut === undefined) return refus('la relecture n’a pas rendu de verdict lisible');
  try {
    const { accepte, constats } = JSON.parse(brut);
    if (typeof accepte !== 'boolean' || !Array.isArray(constats)) return refus('le verdict n’a pas la forme attendue');
    return { accepte: accepte && !constats.some((c) => c?.gravite === 'bloquant'), constats };
  } catch {
    return refus('le verdict n’est pas du JSON');
  }
};

// Un constat illisible n'est jamais une preuve : il laisse l'écran « non vérifié ».
export const lisRecette = (sortie) => {
  const muet = [{ critere: 'recette', etat: 'non vérifiable', vu: 'le modèle n’a pas rendu de constat lisible' }];
  const brut = [...sortie.matchAll(/^\s*VERDICT:\s*(\{.*\})\s*$/gm)].at(-1)?.[1];
  try {
    const { criteres } = JSON.parse(brut);
    if (!Array.isArray(criteres) || criteres.length === 0) return muet;
    return criteres.map(({ critere, etat, vu }) => ({
      critere: String(critere).slice(0, 300), vu: String(vu ?? '').slice(0, 600),
      etat: ['prouvé', 'faux'].includes(etat) && vu ? etat : 'non vérifiable',
    }));
  } catch { return muet; }
};

export const nomDeBranche = ({ number, title }) => {
  const mots = title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return `swe/${number}-${mots.slice(0, 48).replace(/^-+|-+$/g, '')}`;
};

// Les lots que la boucle peut mener seule, du plus pressé au moins pressé. L'étiquette
// « agent-local » passe devant ; sans elle, un lot sensible ou sans porte locale attend un humain.
const HORS_DE_PORTEE = [/traducteur|translator|whisper|nllb/i, /production|déploi|migration|purge|docker|traefik|\bCI\b|workflow|store/i];
export const ordreDesLots = (issues, { choix, dejaVus }) => {
  const etiquetee = (i) => i.labels.some((l) => l.name === 'agent-local');
  const seule = (i) => !HORS_DE_PORTEE.some((r) => r.test(i.title)) && motifsSensibles([i.title]).length === 0
    && !/chiffr|connexion|mot de passe|présence|en ligne/i.test(i.title) && !i.labels.some((l) => /s[ée]curit|security|appels|translator|\bci\b/i.test(l.name));
  return issues
    .filter((i) => !dejaVus.has(i.number) && issuePrete(i).length === 0 && (etiquetee(i) || (choix === 'auto' && seule(i))))
    .sort((a, b) => Number(etiquetee(b)) - Number(etiquetee(a))
      || (a.milestone?.dueOn ?? '9').localeCompare(b.milestone?.dueOn ?? '9') || a.number - b.number);
};

// Une suite native s'exécute hors du bac. Ce que ces lignes ajoutées nomment n'a rien à
// faire dans une app : lancer un programme, lire le Mac hôte.
const HORS_DU_BAC = /\bProcess\s*\(|ProcessBuilder|getRuntime\s*\(|\bposix_spawn|\bpopen\s*\(|\bdlopen\s*\(|\bdlsym\s*\(|[^.\w]system\s*\(|NSUserName|homeDirectoryForUser|NSHomeDirectoryForUser|\/Users\/|\/private\/|SIMULATOR_HOST_HOME|shellScript\s*=|ActionContent|scriptText|\.ssh\b|\bSecItem/;
export const lignesHorsDuBac = (diff) =>
  diff.split('\n').filter((l) => /^\+(?!\+\+ )/.test(l) && HORS_DU_BAC.test(l)).map((l) => l.slice(1).trim());
