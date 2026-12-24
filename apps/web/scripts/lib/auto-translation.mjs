/**
 * « TRADUIRE AUTOMATIQUEMENT », ALLUMÉ PAR LE VRAI GESTE (#26314).
 *
 * L'original est servi par défaut. Une garde qui mesure la TRADUCTION servie
 * (rang du Prisme, piste jouée, extrait traduit) commence donc par faire ce que
 * ferait la personne : ouvrir Réglages et allumer la bascule. Le choix est gardé
 * dans le cache persisté du contexte ; toute page ouverte ensuite le relit.
 */
export async function allumeLaTraductionAutomatique(context, base) {
  const page = await context.newPage();
  await page.goto(`${base}/settings`, { waitUntil: 'load' });
  await page.waitForSelector('[data-settings-annex]');
  if ((await page.getAttribute('[data-settings-annex]', 'aria-expanded')) !== 'true') await page.click('[data-settings-annex]');
  const bascule = page.locator('[data-settings-auto-translation] [role="switch"]');
  await bascule.waitFor();
  if ((await bascule.getAttribute('aria-checked')) !== 'true') await bascule.click();
  await page.waitForFunction(() => Object.values(localStorage).some((valeur) => valeur.includes('"translationDisplay":"translated"')));
  await page.close();
}

/** La langue d'interface choisie par la personne, sans toucher à la locale du navigateur (4e rang de son Prisme). */
export const choisitLaLangueDInterface = (context, langue) =>
  context.addInitScript((code) => localStorage.setItem('meeshy.interface-language', code), langue);

/** Le même choix, SERVI par une passerelle simulée : le corps de `GET /me/preferences`. */
export const PREFERENCES_TRADUITES = {
  application: { theme: 'auto', translationDisplay: 'translated', translationLanguage: 'fr' },
  notification: { pushEnabled: true, soundEnabled: true, contactActivityEnabled: true },
  privacy: {
    showOnlineStatus: true,
    showLastSeen: true,
    showReadReceipts: true,
    showTypingIndicator: true,
    hideProfileFromSearch: false,
    acceptCallsFromNonContacts: true,
    notifyContactsOnReturn: true,
  },
};
