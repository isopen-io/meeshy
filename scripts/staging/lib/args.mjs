// scripts/staging/lib/args.mjs
//
// L'analyse des arguments de l'outil de rotation d'identité de staging (#18982).
// PURE : aucune I/O, testée directement.

const FLAGS = new Set(['--je-suis-sur-staging', '--a-blanc', '--nouvel-appareil', '--sans-message', '--restaurer']);
const VALUED = new Set(['--hote', '--compte-a', '--compte-b', '--conversation', '--appareil-de-a', '--appareil-de-b', '--texte', '--journal']);

/**
 * Transforme `argv` (après `node fichier.mjs`) en options structurées.
 * Lève sur un drapeau inconnu ou une valeur manquante : jamais un argument avalé
 * en silence.
 */
export function parseArgs(argv) {
  const raw = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (FLAGS.has(token)) {
      raw[token] = true;
      continue;
    }
    if (VALUED.has(token)) {
      const value = argv[i + 1];
      if (value === undefined || VALUED.has(value) || FLAGS.has(value)) {
        throw new Error(`Valeur manquante pour ${token}.`);
      }
      raw[token] = value;
      i += 1;
      continue;
    }
    throw new Error(`Argument inconnu : ${token}`);
  }

  const asDeviceId = (token) => {
    const value = raw[token];
    if (value === undefined) return undefined;
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 127) {
      throw new Error(`${token} doit être un numéro d'appareil entre 1 et 127.`);
    }
    return parsed;
  };

  const options = {
    iAmOnStaging: raw['--je-suis-sur-staging'] === true,
    dryRun: raw['--a-blanc'] === true,
    newDevice: raw['--nouvel-appareil'] === true,
    withMessage: raw['--sans-message'] !== true,
    restore: raw['--restaurer'] === true,
    host: raw['--hote'],
    accountA: raw['--compte-a'],
    accountB: raw['--compte-b'],
    conversationId: raw['--conversation'],
    deviceIdA: asDeviceId('--appareil-de-a'),
    deviceIdB: asDeviceId('--appareil-de-b'),
    text: raw['--texte'] ?? 'La clé de sécurité a changé (outil de recette #18982).',
    journal: raw['--journal'],
  };

  // --nouvel-appareil (#24342) ajoute un appareil sous un numéro jamais vu : il
  // n'y a donc pas de --appareil-de-a à viser.
  if (options.newDevice && options.deviceIdA !== undefined) {
    throw new Error("--nouvel-appareil ajoute un appareil neuf : ne combinez pas avec --appareil-de-a.");
  }
  if (options.restore && options.journal === undefined) {
    throw new Error('--restaurer exige --journal <fichier> écrit par une exécution précédente.');
  }

  return options;
}

/**
 * Les paramètres obligatoires d'une MUTATION (hors --a-blanc et --restaurer,
 * qui ont leurs propres exigences). Séparé de `parseArgs` pour que l'analyse
 * pure reste indépendante de la base.
 */
export function assertRunnable(options) {
  if (options.restore) return;
  const required = [['--compte-a', options.accountA], ['--compte-b', options.accountB]];
  const missing = required.filter(([, value]) => value === undefined).map(([name]) => name);
  if (missing.length > 0) {
    throw new Error(`Paramètres requis manquants : ${missing.join(', ')}.`);
  }
  const objectId = /^[a-f0-9]{24}$/;
  for (const [name, value] of [['--compte-a', options.accountA], ['--compte-b', options.accountB], ['--conversation', options.conversationId]]) {
    if (value !== undefined && !objectId.test(value)) {
      throw new Error(`${name} doit être un ObjectId (24 hex).`);
    }
  }
}
