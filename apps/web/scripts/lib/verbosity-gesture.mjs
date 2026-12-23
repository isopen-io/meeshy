/**
 * LES GESTES QUI MÈNENT À UNE VUE SANS ADRESSE (#25825).
 *
 * La recherche globale n'a pas de route : elle se présente PAR-DESSUS la liste
 * (`GlobalSearchOverlay`). Une vue de `verbosity-views.json` peut donc porter
 * `steps`, les gestes qu'un utilisateur ferait depuis `path` — toucher
 * (`tap`), taper au clavier (`type` + `text`), attendre qu'un élément paraisse
 * (`waitFor`) — et `scope`, l'élément dont on compte les mots : une
 * surimpression ne mesure pas la liste qu'elle recouvre.
 *
 * La saisie se pose D'UN SEUL TENANT (`fill`, un seul événement `input`, comme un
 * collage ou une suggestion du clavier) : tapée lettre à lettre sous une machine
 * chargée, la recherche temporisée partait sur « dé » avant « déploiement », et le
 * relevé se stabilisait sur les résultats d'une requête que personne n'a voulue.
 */
const ACTIONS = ['tap', 'type', 'waitFor'];

const isSelector = (value) => typeof value === 'string' && value.trim() !== '';

const stepProblem = (step) => {
  const action = ACTIONS.find((candidate) => step !== null && typeof step === 'object' && candidate in step);
  if (action === undefined) return `geste inconnu ${JSON.stringify(step)} — seuls ${ACTIONS.join(', ')} se jouent`;
  if (!isSelector(step[action])) return `geste « ${action} » sans élément désigné`;
  if (action === 'type' && (typeof step.text !== 'string' || step.text === '')) return `frappe sur ${step.type} sans texte`;
  return null;
};

export const gestureProblems = (views) =>
  views.flatMap((view) => {
    const scope = view.scope !== undefined && !isSelector(view.scope) ? [`${view.name} : « scope » vide — désigne l'élément dont on compte les mots`] : [];
    const steps = (view.steps ?? []).flatMap((step) => {
      const problem = stepProblem(step);
      return problem === null ? [] : [`${view.name} : ${problem}`];
    });
    return [...scope, ...steps];
  });

export const playGesture = async (page, steps) => {
  for (const step of steps ?? []) {
    if ('tap' in step) await page.locator(step.tap).first().click();
    if ('type' in step) {
      const field = page.locator(step.type).first();
      await field.click();
      await field.fill(step.text);
    }
    if ('waitFor' in step) await page.locator(step.waitFor).first().waitFor();
  }
};
