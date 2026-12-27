import { describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

/**
 * LE GARDE ATTEND LA SUPPRESSION CONFIRMÉE, PAS L'OPTIMISTE (#24659).
 *
 * `check-story-self-rail.mjs` supprime ma dernière story, puis recharge
 * `/chats` et lit la pastille centrale. La suppression est optimiste :
 * la rangée part au geste, mais le `DELETE` vole encore quand le garde
 * navigue. Attendre seulement la rangée retirée et l'état vide, c'est
 * attendre l'optimiste — sous charge, le rechargement arrive avant que le
 * registre des suppressions de fixtures (`fixture-story-removals.ts`,
 * écrit après `await send` + import dynamique) ne contienne l'id, et le
 * rail relit la story : trois invariants tombent, sur les deux arbres.
 *
 * Ce témoin garde donc l'ORDRE du garde, son seul contrat vérifiable sans
 * navigateur : capturer l'id avant le menu, attendre le registre (pollé,
 * jamais un délai fixe) entre l'état vide et `goBack` — donc avant le
 * rechargement — et compter cette attente comme un invariant par schéma.
 * Un registre absent ou illisible, ou une confirmation jamais arrivée,
 * doit faire EXPIRER l'attente (8 s) : rouge franc, jamais vert en
 * passant outre. Comme les témoins de garde voisins
 * (`check-thread-chrome.test.ts`), les bornes sont vérifiées présentes
 * avant d'être employées : un `indexOf` à −1 ferait une tranche vide,
 * verte sans rien attester.
 */

const gatePath = fileURLToPath(new URL('./check-story-self-rail.mjs', import.meta.url));
const readGate = async (): Promise<string> => readFile(gatePath, 'utf8');

const MENU = "[data-my-story-menu] [data-viewer-menu-button]";
const EMPTY = "await page.waitForSelector('[data-my-stories-empty]'";

const between = (source: string, from: string, to: string): string => {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start + from.length);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
};

describe('le garde du rail de mes stories attend la confirmation (#24659)', () => {
  test("l'identifiant de la première rangée est capturé avant le menu de suppression", async () => {
    const source = await readGate();
    const menu = source.indexOf(MENU);
    expect(menu).toBeGreaterThan(-1);

    const capture = source.search(/getAttribute\(['"]data-my-story['"]\)|dataset\.myStory/);
    expect(capture).toBeGreaterThan(-1);
    expect(capture).toBeLessThan(menu);
  });

  test("après l'état vide et avant goBack, le garde attend le registre des suppressions de l'id", async () => {
    const source = await readGate();
    const segment = between(source, EMPTY, 'await page.goBack();');

    /* La preuve, pas la réponse réseau : le serveur de garde est statique
       (dist/), aucun DELETE à attendre — l'état que le rechargement lit. */
    expect(segment).toContain('sessionStorage');
    expect(segment).toContain('meeshy.fixtures.removed-posts');
    expect(segment).toContain('waitForFunction');
    expect(segment).toContain('timeout: 8000');
    expect(segment).toContain('JSON.parse');
    expect(segment).toContain('includes(');

    /* Registre absent ou illisible : le prédicat rend false, il ne lève
       pas — l'attente polle jusqu'à expiration au lieu de planter tôt. */
    expect(segment).toMatch(/try\s*\{[\s\S]*?\}\s*catch/);
    expect(segment).toMatch(/catch\s*\{[^}]*return false/);

    /* Le retard de l'import dynamique sous charge se paie en polling,
       jamais en délai fixe. */
    expect(segment).not.toContain('waitForTimeout');
  });

  test("l'attente de confirmation est comptée par schéma et jamais avalée en silence", async () => {
    const source = await readGate();
    const segment = between(source, EMPTY, 'await page.goBack();');
    const wait = segment.indexOf('waitForFunction');
    expect(wait).toBeGreaterThan(-1);

    expect(segment.slice(wait)).toContain('check(');
    expect(segment).not.toContain('.catch(');
  });

  test('le rechargement suit le retour : l’attente précède les deux', async () => {
    const source = await readGate();
    const empty = source.indexOf(EMPTY);
    /* Un premier goBack, après le studio, précède l'état vide : celui qui
       compte est le suivant, celui du retour vers `/chats`. */
    const wait = source.indexOf('meeshy.fixtures.removed-posts', empty);
    const goBack = source.indexOf('await page.goBack();', empty);
    const reload = source.indexOf('await page.reload(', goBack);
    expect(empty).toBeGreaterThan(-1);
    expect(goBack).toBeGreaterThan(empty);
    expect(reload).toBeGreaterThan(goBack);
    expect(wait).toBeGreaterThan(empty);
    expect(wait).toBeLessThan(goBack);
  });

  test('les assertions optimistes et les deux passages sont conservés', async () => {
    const source = await readGate();
    const confirm = source.indexOf('[data-confirm-dialog="my-story-delete"] [data-confirm="confirm"]');
    const modal = source.indexOf('la confirmation doit se fermer AU GESTE');
    const rowGone = source.indexOf("« Supprimer », confirmé, retire réellement la rangée");
    const empty = source.indexOf(EMPTY);
    expect(confirm).toBeGreaterThan(-1);
    expect(modal).toBeGreaterThan(confirm);
    expect(rowGone).toBeGreaterThan(modal);
    expect(empty).toBeGreaterThan(rowGone);

    expect(source).toContain("lirePastilleSansStory('retour par l’historique')");
    expect(source).toContain("lirePastilleSansStory('après rechargement')");
    expect(source).toContain('un VRAI clic au CENTRE de la pastille');
  });
});
