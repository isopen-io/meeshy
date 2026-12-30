/**
 * 1-4 — LES ÉTATS HORS RÉSEAU DU FIL — ceux qu'on oublie parce qu'ils ne sont
 * pas le cas nominal, et qui sont pourtant le cas NOMINAL du réseau visé.
 * EXTRAIT de `check-thread-states.mjs` (#7054) : l'hôte était hors du budget
 * de 1000-1200 lignes (`CLAUDE.md` § Code Style), on extrait AVANT d'ajouter.
 *
 * CE QU'IL MESURE
 *
 * 1. Une conversation SANS HISTORIQUE dessine un état, pas du blanc. Un écran
 *    vide sur un réseau lent se lit comme un chargement qui ne finit pas —
 *    l'interprétation la plus naturelle, et la plus fausse.
 * 2. Hors ligne, l'application ANNONCE la coupure, sans bloquer : elle lit
 *    parfaitement depuis son précache, donc un voile ou une modale
 *    puniraient l'utilisateur pour un état où tout ce qu'il veut lire est là.
 * 3. Un message écrit hors ligne, jamais tenté (`isQueuedOffline`, #25131), se
 *    lit « EN ATTENTE » : sa bulle est dans le fil avec sa coche « en
 *    attente », SANS bande « Non envoyé », SANS geste de reprise, SANS annonce
 *    d'échec aria-live, pastille « hors ligne » (pas « échec »). Rien n'a
 *    échoué : le dire serait le mensonge inverse de celui qu'on gardait avant.
 *    Un vrai échec (erreur portée, tentative faite) garde sa bande — couvert
 *    par les témoins unitaires, pas par ce parcours (aucun appel ne part).
 * 5. Au RETOUR du réseau, l'envoi posé hors ligne part SEUL (#14698,
 *    `outbox-durability-instance.ts` écoute `online`) : la coche quitte
 *    « en attente » sans qu'aucun geste soit demandé, et le message reste dans
 *    le fil, UNE fois. (Le point 4, « réessayer hors ligne », n'a plus d'objet :
 *    il n'y a pas de geste de reprise tant que rien n'a été tenté.)
 *
 * POURQUOI UN NAVIGATEUR RÉEL. `navigator.onLine`, les événements
 * `online`/`offline` et la coupure elle-même n'existent que là. Aucun test
 * unitaire ne peut couper un réseau.
 *
 * POURQUOI `await-fact.mjs`, JAMAIS un délai fixe posé en dur (#7054). Aucune horloge
 * truquée n'est en jeu ici (ni `install` ni `setFixedTime`) : les minuteurs de
 * ce contexte sont les VRAIS minuteurs du navigateur, donc `awaitFact` sonde
 * directement, sans passer par `paused-chronology.mjs`. Chaque lecture d'état
 * qui suivait un délai fixe attend désormais le FAIT qu'elle nomme — la
 * constante mesurait la machine, jamais le produit (leçon 590).
 */
import { awaitCondition, awaitFact } from './await-fact.mjs';

/**
 * LA BANDE D'ÉCHEC ET SON GESTE, DÉSIGNÉS PAR LEURS POIGNÉES (#7337) —
 * `data-send-failed` / `data-send-failed-label` / `data-send-retry`
 * (`FailedSendBand`, `message-blocks.tsx`). Ses assertions cherchaient le texte « Non envoyé » : le Chromium de ce gate est `en-US`
 * (aucune `locale` posée), elles étaient donc vertes PARCE QUE la bande
 * n'était pas traduite. La bande vient désormais du catalogue.
 */
const failedBand = (page) => page.locator('main li [data-send-failed]');

/**
 * Le libellé d'échec énoncé sans langue : non vide, et pas un identifiant de
 * catalogue — une clé absente d'une langue se rend telle quelle, et « non
 * vide » seul la laisserait passer. Ce qui distingue CE texte d'un autre,
 * c'est la poignée qui le désigne, pas le mot qu'il emploie.
 */
const isSpokenLabel = (text, namespace) => typeof text === 'string' && text.trim() !== '' && !text.includes(namespace);

export async function checkOfflineStates({ browser, BASE, expect }) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });

  // --- 1 : la conversation sans historique.
  const empty = await context.newPage();
  await empty.goto(`${BASE}/c/c-nouvelle`, { waitUntil: 'load' });
  // L'état vide suit la langue d'interface (#10645) : désigné par sa poignée, énoncé sans langue.
  await awaitFact(empty.locator('[data-thread-empty] p').first());
  expect(
    isSpokenLabel(await empty.locator('[data-thread-empty] p').first().textContent(), 'thread.empty'),
    "une conversation sans historique dessine son état vide",
  );
  expect(
    (await empty.locator('main li').count()) === 0,
    "l'état vide ne rend aucune bulle",
  );
  await empty.close();

  // --- 2, 3, 4 : la coupure.
  const page = await context.newPage();
  await page.goto(`${BASE}/c/c-deploiement`, { waitUntil: 'load' });
  await page.waitForSelector('main li');

  /* « en ligne, aucun bandeau » est une ABSENCE, qu'aucun délai ne mesure —
     l'assertion suit directement le montage de `main li` (#7054, la ligne
     mesurait la machine : combien de temps la page met à NE PAS afficher un
     bandeau qui n'existe déjà plus depuis le premier rendu). */
  expect(
    (await page.getByText('Hors ligne', { exact: false }).count()) === 0,
    "en ligne, aucun bandeau de coupure",
  );

  await context.setOffline(true);
  await awaitFact(page.locator('[data-sync-pill="offline"]'));
  expect(
    (await page.getByText('Hors ligne', { exact: false }).count()) > 0,
    "hors ligne, la coupure est ANNONCÉE",
  );
  /* Non bloquant : le fil reste lisible, et c'est tout l'intérêt du précache. */
  expect(
    (await page.locator('main li').count()) > 0,
    "hors ligne, le fil reste lisible (aucun voile, aucune modale)",
  );

  /* L'annonce hors écran AVANT l'envoi : elle doit être vide, sans quoi la
     lecture qui suit l'échec ne prouverait pas que c'est L'ÉCHEC qui parle. */
  const liveRegion = page.locator('.offscreen[aria-live="polite"]');
  /* #26868 — « Fil chargé » se dit 1,5 s à l'ouverture : l'envoi attend que la région se soit tue. */
  await awaitCondition(page, () => (document.querySelector('.offscreen[aria-live="polite"]')?.textContent ?? '').trim() === '');
  const announcedBefore = ((await liveRegion.innerText()) ?? '').trim();

  const field = page.getByPlaceholder('Message…');
  await field.fill('Un message écrit sans réseau');
  await field.press('Enter');
  const SENT_TEXT = 'Un message écrit sans réseau';
  const bubble = page.locator('main li').filter({ hasText: SENT_TEXT });
  await awaitFact(bubble.first());

  /**
   * LA COCHE « EN ATTENTE » (#25131) — la poignée est le glyphe `role="img"` du
   * pied de la bulle (`Check`, `message-blocks.tsx`), nommé par `statusLabel`
   * (`message.status.pending`). Son libellé n'est pas relu en français : il
   * doit être énoncé, et ne pas être une clé de catalogue.
   */
  const statusMark = bubble.locator('svg[role="img"][aria-label]');
  const markLabel = async () => ((await statusMark.first().getAttribute('aria-label')) ?? '').trim();
  const markShown = await awaitFact(statusMark.first());
  const pendingLabel = markShown ? await markLabel() : null;
  expect(
    markShown && isSpokenLabel(pendingLabel, 'message.status'),
    `un message écrit hors ligne se lit EN ATTENTE : sa bulle est dans le fil, marquée (libellé ${JSON.stringify(pendingLabel)})`,
  );
  /* ET LA MARQUE EST VUE AU REPOS (#25144), pas seulement présente au DOM : en rangée plate la colonne méta vaut
     `opacity: 0` hors révélé, et l'accusé « pas encore parti » de MON message en sort (`data-pending-delivery`) pour
     rester à l'écran. `checkVisibility` interroge la chaîne des ancêtres — `awaitFact` ne dit que « présent ». */
  const markSeen = markShown
    ? await statusMark.first().evaluate((el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }))
    : false;
  expect(markSeen, "la coche « en attente » de mon message est VUE au repos, sans geste de révélation");
  expect(
    (await page.locator('main li').filter({ hasText: SENT_TEXT }).count()) === 1,
    'hors ligne, la bulle en attente est dans le fil, une seule fois',
  );

  /* Le fait est posé ; on laisse passer deux images avant de lire des ABSENCES,
     pour qu'un effet d'annonce ou de bande qui se déclencherait tard soit vu. */
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

  /**
   * Hors ligne, rien n'a été TENTÉ : ce n'est pas un échec (`isQueuedOffline`).
   * Aucune bande « Non envoyé », aucun geste de reprise (rien à reprendre :
   * le message part seul), la pastille dit « hors ligne » et non « échec »,
   * et la région aria-live reste MUETTE — annoncer un échec qui n'en est pas
   * un serait le mensonge inverse de celui que ce gate gardait.
   */
  expect(
    (await failedBand(page).count()) === 0,
    "hors ligne, aucune bande « Non envoyé » : le message attend, il n'a pas échoué",
  );
  expect(
    (await page.locator('main li [data-send-retry]').count()) === 0,
    'hors ligne, aucun geste de reprise tant que rien n\'a été tenté',
  );
  expect(
    (await page.locator('[data-sync-pill="failed"]').count()) === 0 &&
      (await page.locator('[data-sync-pill="offline"]').count()) > 0,
    "hors ligne, la pastille reste « hors ligne » (aucun « envoi échoué »)",
  );
  const announced = ((await liveRegion.innerText()) ?? '').trim();
  expect(
    announcedBefore === '' && announced === '',
    `aucune annonce aria-live d'échec après un envoi hors ligne (avant ${JSON.stringify(announcedBefore)}, après ${JSON.stringify(announced)})`,
  );

  /* --- 5 : au retour du réseau, l'envoi part SEUL (#14698) — aucun clic. Le
     fait est la FIN de l'état `offline` de la pastille, puis la coche qui
     QUITTE « en attente » : seul le rejeu automatique peut la produire. */
  await context.setOffline(false);
  await awaitFact(page.locator('[data-sync-pill="offline"]'), { state: 'detached' });
  expect(
    (await page.getByText('Hors ligne', { exact: false }).count()) === 0,
    'le bandeau disparaît au retour du réseau',
  );
  const leftPending = await awaitCondition(
    page,
    ({ text, pending }) => {
      const row = [...document.querySelectorAll('main li')].find((li) => li.textContent?.includes(text));
      const label = row?.querySelector('svg[role="img"][aria-label]')?.getAttribute('aria-label')?.trim() ?? null;
      return label !== pending;
    },
    { text: SENT_TEXT, pending: pendingLabel },
  );
  expect(
    leftPending && (await failedBand(page).count()) === 0,
    leftPending
      ? "au retour du réseau, l'envoi part seul : l'attente se retire sans aucun geste, sans bande d'échec"
      : "au retour du réseau, l'envoi part seul : l'attente se retire sans aucun geste — la coche est restée « en attente », rien n'a été rejoué",
  );
  const copies = await page.locator('main li').filter({ hasText: SENT_TEXT }).count();
  expect(
    copies === 1,
    `au retour du réseau, le message reste dans le fil, une seule fois (obtenu : ${copies})`,
  );

  await page.close();
  await context.close();
}
