/**
 * LE PIED D'UNE LISTE D'ADMINISTRATION, MESURÉ AU NAVIGATEUR (#25626) — ce
 * qu'aucun témoin happy-dom ne voit : la GÉOMÉTRIE réelle d'`AdminPager`.
 *
 * À 390 px, le `flex-wrap` posé pour qu'il ne déborde plus à 375 px repliait
 * « Suivants » SEUL sous « Par page [20] Précédents ». La paire forme désormais
 * un groupe sans repli : ce sont les groupes qui passent à la ligne.
 *
 * Constats, à 320 (zoom 200 % d'un téléphone de 640), 390 et 1280 px, en clair
 * et en sombre, en français et en arabe (la page retournée) :
 *  - Précédents et Suivants sur la MÊME ligne (même `top`) ;
 *  - chacun entièrement dans l'écran, aucun débordement horizontal du document ;
 *  - l'ordre suit le sens de l'espace : l'administration se lit de gauche à
 *    droite quelle que soit la langue (D-162, `lang="en" dir="ltr"` à sa
 *    racine), même quand l'arabe retourne l'interface autour d'elle —
 *    Précédents ouvre donc la paire à gauche dans les deux langues.
 *
 * À 195 px (zoom 200 % d'un téléphone de 390, #20633, section 8) la paire
 * seule dépasse sa colonne : elle s'empile alors sur elle-même, sans que rien
 * ne vienne s'intercaler entre ses deux boutons.
 */

const LARGEURS = [320, 390, 1280];
const SCHEMAS = ['light', 'dark'];
const LANGUES = ['fr', 'ar'];

const mesurer = (page) =>
  page.evaluate(() => {
    const boite = (selecteur) => {
      const r = document.querySelector(`[data-admin-list="users"] ${selecteur}`)?.getBoundingClientRect();
      return r === undefined ? null : { top: Math.round(r.top), left: Math.round(r.left), right: Math.round(r.right) };
    };
    return {
      prev: boite('[data-admin-list-prev]'),
      next: boite('[data-admin-list-next]'),
      largeur: window.innerWidth,
      defile: document.documentElement.scrollWidth,
      dir: document.documentElement.dir,
      sens: getComputedStyle(document.querySelector('[data-admin-list="users"] [data-admin-list-next]') ?? document.body).direction,
    };
  });

export async function constateLePager({ browser, base, openContext, check, cliche, attendre, present }) {
  for (const schema of SCHEMAS) {
    for (const langue of LANGUES) {
      const ctx = await openContext(browser, { base, avecAgent: true, langue, schema });
      const { page } = ctx;
      for (const largeur of LARGEURS) {
        const nom = `[${schema} · ${langue} · ${largeur}]`;
        await page.setViewportSize({ width: largeur, height: 844 });
        await page.goto(`${base}/adm/users?offset=20`, { waitUntil: 'load' });
        const peint = await attendre(() => present(page, '[data-admin-list="users"] [data-admin-list-next]'));
        check(peint, `${nom} le pied de la liste des comptes est peint`);
        if (!peint) continue;

        const m = await mesurer(page);
        const { prev, next } = m;
        const tenu = prev !== null && next !== null;
        check(tenu && prev.top === next.top, `${nom} Précédents et Suivants sur une même ligne (top ${prev?.top} / ${next?.top})`);
        check(
          tenu && [prev, next].every((b) => b.left >= 0 && b.right <= m.largeur),
          `${nom} la paire tient dans l’écran (${prev?.left}–${prev?.right}, ${next?.left}–${next?.right} sur ${m.largeur})`,
        );
        check(m.defile <= m.largeur, `${nom} aucun débordement horizontal (scrollWidth ${m.defile})`);
        check(m.dir === (langue === 'ar' ? 'rtl' : 'ltr'), `${nom} l’interface autour porte dir="${m.dir}"`);
        check(m.sens === 'ltr', `${nom} l’administration se lit de gauche à droite quelle que soit la langue (D-162), sens ${m.sens}`);
        check(tenu && prev.left < next.left, `${nom} Précédents ouvre la paire dans le sens de lecture de l’espace`);
        await page.locator('[data-admin-list="users"] [data-admin-list-next]').scrollIntoViewIfNeeded();
        await cliche(page, `pager-${schema}-${langue}-${largeur}`);
      }
      await ctx.close();
    }
  }
}
