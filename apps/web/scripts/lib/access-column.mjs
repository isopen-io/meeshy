/**
 * **LA COLONNE DES PAGES D'ACCÈS SE MESURE UNE FOIS POSÉE, JAMAIS APRÈS UN
 * DÉLAI** (#22786).
 *
 * `check-access-column.mjs` lisait la géométrie 400 ms après avoir vu l'ancre
 * de l'état. Mesuré le 2026-12-07 : mêmes sources, même `dist`, même
 * navigateur, **5 rouges sur 5** dans un clone de longue durée et 3 verts sur
 * 3 dans un worktree neuf, le gabarit qui tombe changeant à chaque passage —
 * « aucun contenu perceptible trouvé ». Et rouge en CI le 2026-12-11 sur
 * `dev` (run 48885603040, tranche 3) : « lien par e-mail — validation en
 * cours @ 1440×900 ». Un délai suivi d'une lecture est un pari sur la vitesse
 * de la machine (cliquet #7176) ; ici le pari se perd sur l'état dont le
 * contenu paraît par une RÉVÉLATION animée.
 *
 * Ce module tient donc ENSEMBLE les deux moitiés qui avaient divergé : la
 * MESURE (ce que « la colonne » veut dire) et l'ATTENTE (quand elle est
 * posée). Elles partagent une SEULE définition du perceptible — l'attente
 * appelle la mesure elle-même, installée dans la page, au lieu de recopier son
 * prédicat. Deux définitions du perceptible, c'est une attente qui verdit sur
 * un fait que la mesure ne lit pas.
 */
import { awaitCondition } from './await-fact.mjs';

/** Posée sur `window` par `installeMesureColonne` : la mesure, et la signature de la dernière lecture de l'attente. */
const CLEF_MESURE = '__meeshyMesureColonne';
const CLEF_SIGNATURE = '__meeshyColonnePosee';

/**
 * LA COLONNE, DANS LA PAGE — le PLUS PETIT ANCÊTRE COMMUN de tout ce qui se
 * lit ou se touche, hors `aria-hidden` et hors de ce qui ne mesure qu'un
 * pixel. Écrite comme une fonction SANS fermeture : elle est sérialisée pour
 * être installée dans la page, et la moindre référence extérieure la
 * casserait silencieusement.
 */
export const mesureColonneDansLaPage = () => {
  const coque = document.querySelector('a.skip-link')?.parentElement ?? null;
  const aire = (el) => {
    const r = el.getBoundingClientRect();
    return r.width * r.height;
  };
  const ecran =
    coque === null
      ? null
      : [...coque.children].filter((el) => !el.matches('a.skip-link, .floating-menus')).sort((a, b) => aire(b) - aire(a))[0] ?? null;
  if (ecran === null) return null;

  const perceptibles = [ecran, ...ecran.querySelectorAll('*')].filter((el) => {
    if (el.closest('[aria-hidden="true"]') !== null) return false;
    const r = el.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) return false;
    const style = getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none') return false;
    const porteTexte = [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? '').trim() !== '');
    return porteTexte || el.matches('input, textarea, select, button, a');
  });
  if (perceptibles.length === 0) return { perceptibles: 0 };

  const lignee = (el) => {
    const chaine = [];
    for (let n = el; n !== null; n = n.parentElement) chaine.unshift(n);
    return chaine;
  };
  const commun = perceptibles.slice(1).reduce((acc, el) => {
    const autre = lignee(el);
    let i = 0;
    while (i < acc.length && i < autre.length && acc[i] === autre[i]) i += 1;
    return acc.slice(0, i);
  }, lignee(perceptibles[0]));
  const colonne = commun[commun.length - 1];
  const r = colonne.getBoundingClientRect();
  /* Un fond peint distingue l'action principale d'un lien de texte ; un
     empilement vertical écarte les puces posées en rangée (l'indicatif du
     téléphone de l'inscription), qui n'ont pas à prendre toute la largeur. */
  const peinte = (style) => style.backgroundImage !== 'none' || !['rgba(0, 0, 0, 0)', 'transparent'].includes(style.backgroundColor);
  const empileVerticalement = (parent) => {
    const s = getComputedStyle(parent);
    if (s.display === 'block') return true;
    if (s.display.endsWith('flex')) return s.flexDirection.startsWith('column');
    if (s.display.endsWith('grid')) return s.gridTemplateColumns.trim().split(/\s+/).length === 1;
    return false;
  };
  const actions = perceptibles
    .filter(
      (el) =>
        el.matches('button, a') &&
        /* repos : ce relevé est attendu par `attendColonnePosee` — aucune animation en cours ET
           une géométrie identique au sondage précédent, plus fort qu'une mise au repos (#24609). */
        el.getBoundingClientRect().height >= 44 &&
        peinte(getComputedStyle(el)) &&
        el.parentElement !== null &&
        empileVerticalement(el.parentElement),
    )
    .map((el) => {
      const s = getComputedStyle(el.parentElement);
      return {
        libelle: (el.textContent ?? '').trim().slice(0, 40),
        largeur: el.getBoundingClientRect().width,
        conteneur: el.parentElement.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight),
        debordLibelle: el.scrollWidth - el.clientWidth,
      };
    });
  return {
    perceptibles: perceptibles.length,
    gauche: r.left,
    droite: innerWidth - r.right,
    largeur: r.width,
    debord: document.documentElement.scrollWidth - innerWidth,
    actions,
    element: `${colonne.tagName.toLowerCase()}.${[...colonne.classList].slice(0, 6).join('.')}`,
  };
};

/** Installe la mesure dans la page — à rejouer après chaque navigation. */
export const installeMesureColonne = (page) =>
  page.evaluate(`window[${JSON.stringify(CLEF_MESURE)}] = ${mesureColonneDansLaPage.toString()}; window[${JSON.stringify(CLEF_SIGNATURE)}] = null;`);

/** La mesure, lue par l'appelant (Node) — la MÊME fonction que celle qu'attend `attendColonnePosee`. */
export const mesureColonne = (page) => page.evaluate(`window[${JSON.stringify(CLEF_MESURE)}]()`);

/**
 * **ATTEND QUE LA COLONNE SOIT POSÉE** : du contenu perceptible, et une
 * géométrie IDENTIQUE à celle du sondage précédent (25 ms plus tôt). La
 * stabilité, et non la seule présence, est ce qui remplace le délai : les
 * états d'accès paraissent par un ressort (`RungReveal`), donc un premier
 * nœud perceptible peut encore être en train de bouger. Rend `false` à
 * l'expiration — l'appelant nomme alors le défaut, comme tout le reste du
 * gate (`awaitCondition` ne lève jamais).
 */
export const attendColonnePosee = (page) =>
  awaitCondition(
    page,
    ([clefMesure, clefSignature]) => {
      /* AUCUNE ANIMATION EN COURS, D'ABORD — les états d'accès paraissent par
         une animation CSS (`.signup-spring`, 320 ms, `app.css`) dont les
         images intermédiaires portent un `transform` : la géométrie lue
         pendant qu'elle joue est celle d'un bouton à l'échelle 0,97, et le
         gate accusait la mise en page de ce que l'animation n'avait pas fini
         (mesuré : « Valider mon compte maintenant » à 292,9 px dans un
         conteneur de 302 px). C'est le FAIT que le délai de 400 ms
         approximait. */
      if (
        document.getAnimations().some((animation) => {
          if (animation.playState !== 'running') return false;
          /* Une PULSATION ne finit jamais : l'attendre rendrait `false` jusqu'à l'expiration, et
             l'appelant nommerait un défaut que la page n'a pas (#24609, même règle que
             `pageAuRepos` dans `reach-at-rest.mjs` — le prédicat ne peut pas s'importer ici,
             cette fonction partant par `toString()` dans la page). */
          const timing = animation.effect?.getComputedTiming?.() ?? {};
          return timing.iterations !== Infinity && timing.endTime !== Infinity;
        })
      )
        return false;
      const m = window[clefMesure]();
      if (m === null || m.perceptibles === 0) return false;
      /* LA SIGNATURE PORTE TOUT CE QUE LE GATE JUGE, pas seulement la colonne
         (#22786, revue) : la colonne atteint ses 384 px pendant qu'un bouton
         à l'intérieur grandit encore (mesuré : « Valider mon compte
         maintenant » à 299,6 px dans un conteneur de 302 px, le ressort de
         `RungReveal` à 0,992). Une stabilité qui ne couvre pas la mesure
         rendrait un rouge sur une géométrie en chemin — le défaut même qu'on
         retire. */
      const signature = JSON.stringify([
        m.perceptibles,
        Math.round(m.gauche),
        Math.round(m.droite),
        Math.round(m.largeur),
        m.debord,
        m.actions.map((a) => [a.libelle, Math.round(a.largeur * 10), Math.round(a.conteneur * 10), a.debordLibelle]),
      ]);
      const posee = window[clefSignature] === signature;
      window[clefSignature] = signature;
      return posee;
    },
    [CLEF_MESURE, CLEF_SIGNATURE],
  );
