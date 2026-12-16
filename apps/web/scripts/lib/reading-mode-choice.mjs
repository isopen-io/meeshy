/**
 * LE MODE D'AFFICHAGE SE CHOISIT AVEC LE FOND (#24154) — la puce « Mode de
 * lecture » a quitté l'en-tête du fil : le mode se règle désormais dans la
 * feuille « Fond et couleur », section « Affichage des messages », ouverte
 * depuis les détails de la conversation (`appearance-reading-mode-section.tsx`,
 * miroir iOS `ConversationReadingModeSection`). Un `radiogroup` : « Automatique »
 * d'abord, puis les cinq modes du catalogue, un mode indisponible grisé
 * (`aria-disabled`) avec sa raison.
 *
 * NEUF gardes posaient un mode par la puce, chacun avec sa copie du parcours ;
 * le parcours a changé, et les neuf sont tombés ensemble. Ce module est le
 * chemin UNIQUE : un garde qui veut un mode passe par ici, et le jour où le
 * parcours bouge encore, il ne bouge qu'ici.
 *
 * LE TEMPS EST REMIS PAR L'APPELANT. Un garde sous horloge EN PAUSE
 * (`paused-chronology.mjs`) ne peut pas attendre au temps mural : il passe
 * `until`, qui fait avancer SA chronologie. Sans `until`, on sonde la page
 * (`awaitCondition`) — jamais un délai fixe (`fixed-delay-ratchet.test.ts`).
 */
import { awaitCondition } from './await-fact.mjs';

const DOOR = '[data-thread-avatar-door="details"], [data-thread-title-details]';
const ENTRY = 'dialog[open] [data-conversation-appearance-entry]';
export const READING_MODE_GROUP = '[data-appearance-reading-mode] [role="radiogroup"]';

const wallClock = (page) => (predicate, arg) => awaitCondition(page, predicate, arg);

/** Une attente sous chronologie en pause : le prédicat de page est relu à chaque pas de SA chronologie. */
export const chronologyUntil = (page, chrono, budgetMs) => (predicate, arg) =>
  chrono.factBefore(chrono.now() + budgetMs, () => page.evaluate(predicate, arg));

/** Le choix nommé, dans la section ouverte. */
export const readingModeChoice = (page, name) => page.locator(READING_MODE_GROUP).getByRole('radio', { name });

/** Le choix coché, lu par sa clé (`auto`, `focal`, `script`, `bubbles`, `summary`, `river`) — aucune langue. */
export const checkedReadingModeChoice = (page) =>
  page.locator(`${READING_MODE_GROUP} [role="radio"][aria-checked="true"]`).getAttribute('data-reading-mode-choice');

/**
 * L'ENTRÉE « FOND ET COULEUR » EST AU PIED DES DÉTAILS, sous des sections qui
 * se chargent après l'ouverture (médias, épinglés, membres, statistiques) :
 * tant qu'elles arrivent, elle descend. Un toucher lancé entre le relevé de
 * stabilité de Playwright et son clic tombe sur ce qui a pris sa place, et le
 * choix ne s'ouvre pas (CI, run 49862846397 : dix secondes d'attente, puis la
 * feuille des détails seule). Compter des relevés immobiles ne tient pas : sous
 * chronologie en pause, le budget de l'appelant n'en laisse que quelques-uns.
 * On retouche donc l'entrée UNE fois, et seulement si les détails sont restés
 * la seule feuille : un toucher qui a ouvert autre chose est un défaut à dire.
 */
const ENTRY_TOUCHES = 2;

const entryShown = () => document.querySelector('dialog[open] [data-conversation-appearance-entry]') !== null;
const choicesShown = () => document.querySelector('[data-appearance-reading-mode] [role="radiogroup"]') !== null;
const openSheets = (page) => page.evaluate(() => document.querySelectorAll('dialog[open]').length);

/** Ce qui a manqué, dit par le parcours lui-même : un délai dépassé muet ne désigne aucun pas. */
const missedStep = (step) => {
  console.log(`  parcours du choix du mode : ${step}`);
  return null;
};

async function touchEntry(page, until) {
  for (let touch = 0; touch < ENTRY_TOUCHES; touch += 1) {
    if ((await openSheets(page)) !== 1) return "une feuille s'est ouverte par-dessus les détails sans montrer « Affichage des messages »";
    await page.locator(ENTRY).first().click();
    if (await until(choicesShown)) return null;
  }
  return "« Affichage des messages » n'a pas paru après deux touchers sur « Fond et couleur »";
}

/**
 * Ouvre les détails du fil, puis « Fond et couleur » : rend le `radiogroup`
 * « Affichage des messages », ou `null` si un des pas n'a pas abouti — le pas
 * manqué est écrit, et les feuilles ouvertes sont refermées, pour que le garde
 * suivant ne bute pas sur elles.
 */
export async function openReadingModeChoices(page, { until = wallClock(page) } = {}) {
  /* Pendant la saisie, l'en-tête se réduit au retour et à l'avatar, sans porte vers les détails (#21705) : une
     sortie du Résumé qui pré-adresse une citation met le composeur au focus. On le quitte, comme le pouce. */
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
  await page.locator(DOOR).first().click();
  const missed = (await until(entryShown)) ? await touchEntry(page, until) : "l'entrée « Fond et couleur » n'a pas paru dans les détails";
  if (missed === null) return page.locator(READING_MODE_GROUP);
  await closeReadingModeChoices(page, { until });
  return missedStep(missed);
}

/**
 * Referme « Fond et couleur » puis les détails, une feuille par RETOUR : chaque
 * feuille pose son entrée d'historique (`backDismiss`, `use-back-dismiss.ts`),
 * et le retour les referme une à une, sur téléphone comme ici
 * (`check-stacked-layers.mjs` le prouve). On attend enfin que l'historique
 * soit revenu au fil : un garde qui navigue ensuite ne doit pas consommer le
 * retour d'une feuille.
 */
export async function closeReadingModeChoices(page, { until = wallClock(page) } = {}) {
  for (;;) {
    const before = await page.evaluate(() => ({ open: document.querySelectorAll('dialog[open]').length, marker: window.history.state?.backDismiss ?? null }));
    if (before.open === 0) break;
    await page.goBack();
    /* La feuille fermée ET l'historique posé sur l'entrée de la suivante, avant le retour suivant. */
    const closed = await until(
      ({ open, marker }) => document.querySelectorAll('dialog[open]').length < open && (window.history.state?.backDismiss ?? null) !== marker,
      before,
    );
    if (!closed) return false;
  }
  return until(() => document.querySelector('dialog[open]') === null && typeof window.history.state?.backDismiss !== 'string');
}

/** Choisit un mode par son nom visible, puis referme les feuilles. Rend `false` si le parcours n'a pas abouti. */
export async function chooseReadingMode(page, name, options = {}) {
  if ((await openReadingModeChoices(page, options)) === null) return false;
  await readingModeChoice(page, name).click();
  return closeReadingModeChoices(page, options);
}

/**
 * Le mode DÉJÀ mémorisé avant le premier rendu — la même clé que le choix fait
 * à la main (`src/lib/reading-mode/store.ts`, portée du lecteur de fixture).
 * Pour un garde dont le mode est une PRÉMISSE, pas l'objet : posé une fois, il
 * ne réécrit pas un choix fait ensuite dans la page.
 */
export const rememberReadingMode = (context, conversationId, mode) =>
  context.addInitScript(
    ({ key, mode }) => {
      try {
        if (localStorage.getItem(key) === null) localStorage.setItem(key, mode);
      } catch {
        /* sans stockage, le fil retombe sur son mode par défaut — le garde le dira. */
      }
    },
    { key: `meeshy.reading-mode.u_u-viewer.${conversationId}`, mode },
  );
