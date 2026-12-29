/**
 * L'ATTEIGNABILITÉ AU REPOS, ÉCRITE UNE FOIS — ET QUI NE PERD PLUS CE QU'ELLE
 * NE SAIT PAS MESURER (#7040).
 *
 * Sept gates de peau portaient une copie de ce relevé : « chaque contrôle et
 * chaque texte VISIBLE retombe sur lui-même à son centre (`elementFromPoint`)
 * et fait au moins 44 px de haut ». Six mot pour mot, la septième
 * (`check-notifications.mjs`) par deux prédicats en ligne. Toutes ouvraient sur
 * la même ligne :
 *
 *     const visible = (r) => r.width > 0 && r.height > 0
 *       && x > 0 && x < innerWidth && y > 0 && y < innerHeight;
 *     const measure = (el) => { if (!visible(el.getBoundingClientRect())) return []; … };
 *
 * **`visible()` est un FILTRE, pas une assertion.** Un contrôle dont le centre
 * tombe à `x = −326` rend un tableau VIDE : il ne casse rien, il n'apparaît
 * dans aucun relevé, et le gate reste **vert avec un contrôle de moins**. Les
 * assertions en aval (`controls.length >= N && blocked.length === 0`) ne
 * peuvent pas le voir — le plancher `>= N` est le seul rempart, et il est posé
 * bien en dessous du nombre réel.
 *
 * C'est exactement le défaut qu'il fallait attraper. #7037 (iOS) rapporte un
 * bouton « Fermer » à `x = −326,3` pour un viewport de 402 pt — et le gate qui
 * devrait le dire l'excluait par construction.
 *
 * ── LE CŒUR DU LOT EST LE TRI, PAS LE SIGNALEMENT ───────────────────────────
 *
 * Un prédicat qui crie dès qu'une boîte sort du cadre est aussi inutile qu'un
 * prédicat aveugle. Trois familles sont LÉGITIMEMENT hors cadre :
 *
 *  · la page VOISINE d'un carrousel, à `translateX(±100%)`, montée pour la
 *    fenêtre de rendu et écrêtée par la piste ;
 *  · la rangée sous la ligne de flottaison d'un scroller — mesurée ailleurs,
 *    amenée au milieu de l'écran (`reachScrolled`, `reachRows`, `reachCards`) ;
 *  · ce que l'auteur DÉCLARE hors scène : `inert`, `aria-hidden`, `hidden`,
 *    `visibility:hidden`.
 *
 * Elles s'écartent donc par une raison ÉCRITE et COMPTÉE (`exclus`), jamais par
 * un tableau vide — qui ne distingue pas « écarté à bon droit » de « perdu ».
 * `resumeExclusions()` remet ce décompte aux gates pour qu'il figure dans leur
 * journal : **c'est le silence, pas le filtre, qui a coûté le défaut.**
 *
 * ── POURQUOI LA DÉCISION EST ICI ET NON DANS LA PAGE ────────────────────────
 *
 * La page ne remonte que des FAITS — la boîte, les cadres qui l'écrêtent, ce
 * que `elementFromPoint` a touché, ce que l'auteur a déclaré. Le VERDICT est
 * pur, en node, donc jouable sans navigateur : `reach-at-rest.test.ts` le
 * rougit sur l'arithmétique exacte de #7037. Une règle recopiée dans sept
 * `page.evaluate` n'aurait, elle, aucun témoin possible — c'est la forme même
 * du défaut qu'on corrige.
 *
 * Même raison d'être que `browser.mjs` et `gate-server.mjs` dans ce dossier :
 * une chose écrite à plusieurs endroits finit par être écrite de plusieurs
 * façons, et c'est l'endroit qu'on ne teste pas qui porte la mauvaise.
 */

/** Ce que l'auteur peut DÉCLARER pour sortir un élément de la scène. */
const DECLARATIONS = [
  ['[inert]', 'inert'],
  ['[aria-hidden="true"]', 'aria-hidden'],
  ['[hidden]', 'hidden'],
];

const nombre = (v) => v.toFixed(1).replace('.', ',');

/**
 * UN ÉCRÊTEUR N'EXCUSE QUE CE QU'UN GESTE RAMÈNE.
 *
 * C'est la borne que ce lot a dû poser après avoir vu sa propre mutation
 * BLANCHIE : un contrôle d'en-tête poussé à `translateX(-1000px)` — le fait
 * exact de #7037 — sortait du `DIV.flex` qui le contient, et cet écrêteur
 * l'écartait poliment du relevé. Le gate rougissait quand même, mais par le
 * PLANCHER de comptage (1 mesuré au lieu de 2) : le vieux rempart, pas la
 * mesure. **Un conteneur qui écrête aurait suffi à blanchir n'importe quel
 * défaut.**
 *
 * La question n'est donc pas « est-il hors du cadre de son conteneur ? » mais
 * « un GESTE l'y ramène-t-il ? » — et cela se MESURE : le conteneur défile-t-il
 * sur l'axe par lequel l'élément sort ? Une rangée sous la ligne de flottaison
 * de `#contenu` (qui défile en y) est ramenée par un défilement — c'est
 * d'ailleurs ce que font `reachScrolled`, `reachRows` et `reachCards`. Une
 * capsule au-delà du bord droit d'un rail horizontal l'est aussi. Un contrôle
 * poussé hors d'une boîte de troncature, non : il est PERDU, et il se juge
 * comme n'importe quel élément posé — par le cadre de l'écran.
 *
 * Corollaire assumé : un carrousel qui déplace ses pages par `transform` ne
 * crée AUCUN défilement, donc ses pages voisines ne sont pas excusées par cette
 * voie. Elles doivent se DÉCLARER (`aria-hidden="true"`, `inert`) — ce qui est
 * la bonne chose à faire pour un lecteur d'écran de toute façon, et ce que « les
 * exclure explicitement, jamais par accident » veut dire.
 */
const ecarte = (e, x, y) => {
  const sortEnX = !(x > e.left && x < e.right);
  const sortEnY = !(y > e.top && y < e.bottom);
  if (!sortEnX && !sortEnY) return false;
  return (!sortEnX || e.defileX) && (!sortEnY || e.defileY);
};

/**
 * LE VERDICT D'UN FAIT — pur, sans DOM.
 *
 * L'ordre compte : ce qui est DÉCLARÉ prime (c'est une intention, pas un
 * accident), puis une boîte sans surface (dont le centre ne veut rien dire),
 * puis l'écrêtage par un conteneur QUI DÉFILE, et seulement alors le cadre de
 * l'écran.
 */
export const classerAtteinte = (fait) => {
  const { nom, left, top, width, height, toucher, par, declare, ecrans, cadre } = fait;

  if (declare !== null && declare !== undefined) return { exclu: true, nom, raison: declare };
  if (width <= 0 || height <= 0) return { exclu: true, nom, raison: 'boîte vide' };

  const x = left + width / 2;
  const y = top + height / 2;

  const ecran = ecrans.find((e) => ecarte(e, x, y));
  if (ecran !== undefined) return { exclu: true, nom, raison: `écrêté par ${ecran.nom}` };

  if (!(x > 0 && x < cadre.largeur && y > 0 && y < cadre.hauteur)) {
    return { exclu: false, nom, ok: false, par: `hors du cadre (${nombre(x)} ; ${nombre(y)})`, hauteur: height, raison: 'hors viewport' };
  }

  const ok = toucher === 'lui-même';
  return { exclu: false, nom, ok, par, hauteur: height, raison: ok ? 'atteint' : 'volé' };
};

/** Le décompte des écartés, groupé par raison — destiné au JOURNAL du gate. */
export const resumeExclusions = ({ exclus }) => {
  if (exclus.length === 0) return '0 écarté';
  const parRaison = new Map();
  for (const e of exclus) parRaison.set(e.raison, (parRaison.get(e.raison) ?? 0) + 1);
  const detail = [...parRaison.entries()].map(([raison, n]) => `${n} ${raison}`).join(', ');
  return `${exclus.length} écarté${exclus.length > 1 ? 's' : ''} : ${detail}`;
};

/**
 * LE RELEVÉ DES FAITS, DANS LA PAGE.
 *
 * `porteeTextes` (optionnelle) élargit la cible du toucher des TEXTES, et
 * d'eux seuls : `check-notifications` juge qu'un texte de rangée est atteint
 * dès que le point retombe sur SA RANGÉE (`[data-notification]`), pas sur le
 * `<span>` exact — une question différente de celle des autres gates, donc un
 * paramètre et non une copie. Un CONTRÔLE, lui, se juge toujours sur lui-même :
 * une portée qui vaudrait pour les deux familles prendrait en silence un
 * contrôle hors de toute rangée pour un contrôle volé.
 */
const relever = (page, { controls, texts, porteeTextes }) =>
  page.evaluate(
    ([controlsSel, textsSel, porteeSel, declarations]) => {
      const nomDe = (el) => {
        const id = el.id === '' ? '' : `#${el.id}`;
        const classe = el.classList.length === 0 ? '' : `.${el.classList[0]}`;
        return `${el.tagName}${id}${classe}`;
      };

      /* Les cadres qui ÉCRÊTENT réellement l'élément, et sur quel axe un GESTE
         y ramène ce qui en sort.

         DEUX BORNES À LA REMONTÉE, et toutes deux vont dans le sens SÛR — lister
         un écrêteur DE TROP rendrait le gate aveugle à nouveau, ce qui est
         exactement le défaut corrigé.

          · elle s'arrête à `body` : `html`/`body` en `overflow:hidden` est la
            règle de l'app, et les compter ré-avalerait le hors-viewport qu'on
            cherche — le cadre de l'écran est jugé à part, seule sa juridiction ;
          · elle s'arrête à un élément `position: fixed`, dont le BLOC CONTENEUR
            est le viewport : aucun ancêtre ne l'écrête. Sans cette borne, la
            croix d'un plein écran `fixed inset-0` monté SOUS un défileur serait
            « écrêtée » par ce défileur dès qu'elle en sortirait — un contrôle
            perdu, poliment écarté du relevé. */
      const ecransDe = (el) => {
        const out = [];
        let node = el;
        while (getComputedStyle(node).position !== 'fixed') {
          const p = node.parentElement;
          if (p === null || p === document.body) break;
          const s = getComputedStyle(p);
          if (s.overflowX !== 'visible' || s.overflowY !== 'visible') {
            const r = p.getBoundingClientRect();
            out.push({
              nom: nomDe(p),
              left: r.left,
              top: r.top,
              right: r.right,
              bottom: r.bottom,
              defileX: p.scrollWidth > p.clientWidth + 1,
              defileY: p.scrollHeight > p.clientHeight + 1,
            });
          }
          node = p;
        }
        return out;
      };

      const declareDe = (el) => {
        for (const [selecteur, raison] of declarations) if (el.closest(selecteur) !== null) return raison;
        const visibilite = getComputedStyle(el).visibility;
        return visibilite === 'hidden' || visibilite === 'collapse' ? `visibility:${visibilite}` : null;
      };

      const fait = (el, porteeDuToucher) => {
        const r = el.getBoundingClientRect();
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        /* `elementFromPoint` rend `null` hors du viewport : le toucher n'est
           relevé que là où la question a un sens. Le verdict, lui, est rendu en
           node — c'est lui qui dira « hors viewport » plutôt que « rien ». */
        const dedans = x > 0 && x < innerWidth && y > 0 && y < innerHeight;
        const hit = dedans ? document.elementFromPoint(x, y) : null;
        const cible = porteeDuToucher === null ? el : el.closest(porteeDuToucher);
        return {
          nom: el.getAttribute('aria-label') ?? (el.textContent ?? '').trim().slice(0, 40),
          left: r.left,
          top: r.top,
          width: r.width,
          height: r.height,
          toucher: hit === null ? 'rien' : cible !== null && (hit === cible || cible.contains(hit)) ? 'lui-même' : 'un autre',
          par: hit === null ? 'rien' : hit.closest('.floating-menus') !== null ? 'un disque flottant' : hit.tagName,
          declare: declareDe(el),
          ecrans: ecransDe(el),
          cadre: { largeur: innerWidth, hauteur: innerHeight },
        };
      };

      return {
        controls: [...document.querySelectorAll(controlsSel)].map((el) => fait(el, null)),
        texts: textsSel === null ? [] : [...document.querySelectorAll(textsSel)].map((el) => fait(el, porteeSel)),
      };
    },
    [controls, texts ?? null, porteeTextes ?? null, DECLARATIONS],
  );

/**
 * CE QUI ENTRE N'EST PAS AU REPOS — et « ce qui entre » est plus large qu'une
 * modale (#18362, élargi par #24558).
 *
 * #18362 a posé la règle pour le `<dialog>` : la feuille monte du bas en 280 ms,
 * la fenêtre centrée entre en fondu, et le fantôme d'une modale fermée s'efface
 * par-dessus l'écran. Relever pendant ce temps rendrait « hors viewport » un
 * contrôle qui est en chemin.
 *
 * **Le `<dialog>` n'est pas la seule chose qui entre.** `useLayerPresence` /
 * `layerMotion` (#18327) montent en mouvement un menu ancré, un bandeau, un
 * toast, une liste flottante — et une PASTILLE — en posant `data-layer-motion`
 * sur l'élément animé. Ces couches ne sont pas des `<dialog>` : le sélecteur de
 * #18362 ne les voyait pas.
 *
 * Ce que cela a coûté, et c'est MESURÉ (#24558) : `--layer-scale: 0.85` sur la
 * pastille d'« Ajouter des membres » (#18318) fait rendre **37** à
 * `getBoundingClientRect().height` d'un bouton qui déclare `minHeight: 44` et
 * qui l'EST au repos — la boîte rendue est la boîte TRANSFORMÉE. Quatre
 * invariants rompus sur `dev`, et le garde avait raison de mesurer : c'est le
 * MOMENT de sa mesure qui était faux.
 *
 * > **Une règle écrite pour un sélecteur ne couvre pas la propriété.** « Ce qui
 * > entre n'est pas au repos » est vrai de tout élément qui se déclare en
 * > mouvement ; l'avoir écrit pour `dialog` l'a laissée fausse pour la seconde
 * > famille d'éléments animés que le dépôt a introduite ensuite. C'est la leçon
 * > 261 appliquée à un sélecteur de garde : il ferme la classe dans la langue où
 * > on l'a énoncée.
 *
 * ── UNE ANIMATION INFINIE SE DEMANDE AU NAVIGATEUR, ELLE NE SE DEVINE PAS ────
 *
 * Ce paragraphe REMPLACE celui qui disait « le délai est la seule borne qui ne
 * dépende pas de deviner lesquelles [des animations] sont infinies ». Il n'y a
 * rien à deviner : `getComputedTiming()` rend `iterations: Infinity` et
 * `endTime: Infinity`, et **deux gardes du dépôt le demandaient déjà** —
 * `railButtonsSettled` (`check-calls-controls.mjs`) et le repos des scènes
 * (`check-feed-scenes.mjs`). Le délai restait donc le seul mécanisme ICI, pas
 * dans le dépôt.
 *
 * Ce que ce choix coûtait est mesurable : sur toute page portant une pulsation
 * (point de présence, indicateur d'attente, anneau d'enregistrement), chaque
 * appel attendait **3 000 ms pleines** puis relevait quand même. Le verdict
 * était le bon ; le prix était une seconde de garde par mesure, et surtout un
 * délai épuisé était INDISCERNABLE d'une animation réellement bloquée.
 *
 * Une pulsation est donc AU REPOS — elle ne finira pas, et un garde qui
 * l'attend attend pour toujours. Le délai redevient ce qu'un délai doit être :
 * un filet, pas le mécanisme.
 *
 * ── ET UNE TRANSITION CSS EN COURS N'EST PAS AU REPOS ────────────────────────
 *
 * Quatre copies de cette loi écartent les `CSSTransition`
 * (`!(animation instanceof CSSTransition) || …`). C'est l'erreur exactement
 * inverse : une transition est le mécanisme même par lequel une couche ENTRE —
 * `--layer-scale: 0.85` ci-dessus est une transition. Les exclure rend le repos
 * aveugle au seul mouvement que ce site existe pour attendre.
 */
export const EN_MOUVEMENT = 'dialog, [data-layer-motion]';

/**
 * LE PRÉDICAT DU REPOS, ET LE SEUL.
 *
 * Il s'exécute DANS la page, donc il ne lit que des globales — et c'est
 * justement ce qui le rend jouable sur un `document` simulé, sans navigateur.
 * C'est la raison de son export : la loi se teste, elle ne se relit pas.
 */
export const pageAuRepos = (selecteur) =>
  document.querySelector('[data-dialog-ghost]') === null &&
  document.getAnimations().every((animation) => {
    if (animation.playState !== 'running') return true;
    const timing = animation.effect?.getComputedTiming?.() ?? {};
    if (timing.iterations === Infinity || timing.endTime === Infinity) return true;
    const cible = animation.effect?.target;
    return !(cible instanceof Element) || cible.closest(selecteur) === null;
  });

/**
 * ATTENDRE LE REPOS. `selecteur` restreint ce qui compte comme « en mouvement »
 * — un garde qui n'attend qu'une famille de couches (un rail, une scène) le dit
 * ici plutôt que de réécrire le prédicat.
 */
export const auRepos = (page, { selecteur = EN_MOUVEMENT, timeout = 3000 } = {}) =>
  page.waitForFunction(pageAuRepos, selecteur, { timeout }).catch(() => undefined);

/**
 * AU REPOS : chaque contrôle et chaque texte, à son centre.
 *
 * Rend `{ controls, texts, exclus }`. `controls`/`texts` portent la forme que
 * les gates lisaient déjà (`{ nom, ok, par, hauteur }`) — augmentée de
 * `raison` — et contiennent DÉSORMAIS les éléments hors viewport, `ok: false`.
 * `exclus` porte ce qui a été écarté, et POURQUOI.
 */
export const reachAtRest = async (page, { controls, texts, porteeTextes } = {}) => {
  await auRepos(page);
  const faits = await relever(page, { controls, texts, porteeTextes });
  const out = { controls: [], texts: [], exclus: [] };
  for (const [quoi, cle] of [
    ['contrôle', 'controls'],
    ['texte', 'texts'],
  ]) {
    for (const f of faits[cle]) {
      const verdict = classerAtteinte(f);
      if (verdict.exclu) out.exclus.push({ quoi, nom: verdict.nom, raison: verdict.raison });
      else out[cle].push({ nom: verdict.nom, ok: verdict.ok, par: verdict.par, hauteur: verdict.hauteur, raison: verdict.raison });
    }
  }
  return out;
};

/**
 * LA LOI DES 44 PT PORTE SUR LA BOÎTE RENDUE — ET CELA SE DIT, PARCE QUE DEUX
 * MESURES RÉPONDENT À DEUX QUESTIONS (#24563).
 *
 * #24558 a été corrigé en parallèle par deux sessions, et la correction gardée à
 * la fusion remplace `getBoundingClientRect().height` par **`offsetHeight`**.
 * Le choix est juste pour le défaut visé — une pastille qui ENTRE en `pop`
 * (`--layer-scale: 0.85`, #18318) rend 37 pour une cible qui déclare 44 — mais
 * il déplace ce que le garde peut VOIR, et l'arbitrage n'était écrit nulle part :
 *
 * | mesure | une cible qui ENTRE | une cible DURABLEMENT réduite |
 * |---|---|---|
 * | boîte rendue, sans attendre | **rougit à tort** | rougit |
 * | `offsetHeight` | passe | **passe à tort** |
 * | boîte rendue, APRÈS `auRepos` | passe | rougit |
 *
 * **La loi des 44 pt porte sur ce que le DOIGT atteint.** Un doigt ne touche pas
 * une boîte de mise en page : il touche des pixels, et `transform: scale(.8)`
 * posé en CSS permanent fait d'une cible qui déclare 44 une cible de 35 à
 * l'écran, qu'`offsetHeight` continue de rapporter à 44. La question est donc
 * « la cible RENDUE fait-elle 44 ? », et la troisième ligne du tableau est la
 * seule qui la pose sans se tromper de moment. Les deux moitiés existaient déjà
 * — `auRepos` ci-dessus et le rect — il n'y avait qu'à les composer, et à poser
 * la composition À UN SEUL ENDROIT pour qu'aucun gate n'ait à s'en souvenir.
 *
 * ── CE QUE LA COMPOSITION DOIT PORTER, ET QU'UN GATE OUBLIE ──────────────────
 *
 * Elle ne porte pas que l'attente. **La boîte rendue d'une cible qui déclare
 * exactement 44 FLAPPE sous le pixel**, et c'est mesuré : `min-h-11` vaut
 * 2,75 rem, et le rect rend `44.000030517578125` en clair contre
 * `43.999969482421875` en sombre, SUR LE MÊME ARBRE (#18607). Un `>= 44` nu
 * rougit donc une passe sur deux, en accusant tantôt le thème clair tantôt le
 * sombre. `offsetHeight`, qui arrondit, n'a jamais eu ce défaut — c'est le
 * deuxième prix du passage au rect, et il se paie ici une fois pour toutes :
 * une cible réellement trop petite l'est de plusieurs pixels, jamais de trois
 * cent-millièmes.
 *
 * ── ET LE VERDICT NOMME LA CAUSE, PARCE QU'IL PEUT ──────────────────────────
 *
 * Relever les DEUX boîtes ne coûte rien et change ce que le gate sait dire. Une
 * cible à 35 qui déclare 44 en mise en page n'est pas « trop courte » : elle est
 * RÉDUITE, par une transformation que son auteur a posée. Les deux défauts se
 * corrigent à des endroits différents — l'un dans la taille, l'autre dans le
 * `transform` —, donc le garde les distingue plutôt que de rendre un nombre et
 * de laisser chercher.
 *
 * Même raison d'être que `classerAtteinte` au-dessus : la page ne remonte que
 * les deux FAITS, le verdict est pur, donc jouable sans navigateur.
 */
export const TAP_FLOOR = 44;

/**
 * La tolérance sous le pixel, et sa seule raison d'être : la boîte rendue d'une
 * cible qui déclare exactement 44 tombe à ±0,00003 px selon la passe (#18607).
 * Un demi-pixel sépare ce bruit d'un défaut — aucune cible trop petite ne l'est
 * de moins.
 */
export const TOLERANCE_SOUS_PIXEL = 0.5;

/**
 * LE VERDICT D'UNE CIBLE — pur, sans DOM.
 *
 * `rendue` est la hauteur de la boîte RENDUE (ce que le doigt touche),
 * `miseEnPage` celle de la boîte de MISE EN PAGE (`offsetHeight`, aveugle aux
 * transformations). La seconde ne décide rien : elle ne sert qu'à NOMMER la
 * cause quand la première est en défaut.
 */
export const classerCible = ({ nom, rendue, miseEnPage, plancher = TAP_FLOOR }) => {
  if (rendue >= plancher - TOLERANCE_SOUS_PIXEL) return { nom, ok: true, rendue, miseEnPage, raison: 'atteinte' };
  if (miseEnPage >= plancher) return { nom, ok: false, rendue, miseEnPage, raison: 'réduite par une transformation' };
  return { nom, ok: false, rendue, miseEnPage, raison: 'trop courte' };
};

/**
 * LES CIBLES D'UN SÉLECTEUR, MESURÉES AU REPOS.
 *
 * Rend un verdict par élément, dans l'ordre du document. Un sélecteur sans
 * correspondance rend un tableau vide — c'est au gate de poser son plancher de
 * comptage, comme il le fait déjà pour `reachAtRest` : **un relevé vide ne
 * casse rien**, et c'est le silence, pas le filtre, qui a coûté #7040.
 */
export const ciblesAuRepos = async (page, selecteur, { plancher = TAP_FLOOR } = {}) => {
  await auRepos(page);
  const faits = await page.$$eval(selecteur, (els) =>
    els.map((el) => ({
      nom: el.getAttribute('aria-label') ?? (el.textContent ?? '').trim().slice(0, 40),
      rendue: el.getBoundingClientRect().height,
      miseEnPage: el.offsetHeight,
    })),
  );
  return faits.map((fait) => classerCible({ ...fait, plancher }));
};

/** Ce qu'un gate met dans son message : la hauteur rendue, et la cause si défaut. */
export const resumeCibles = (cibles) =>
  JSON.stringify(cibles.map((c) => (c.ok ? Math.round(c.rendue) : `${c.nom || '?'} : ${Math.round(c.rendue)} — ${c.raison}`)));

/**
 * LES PUCES D'UNE RANGÉE SOUS LE PLANCHER (#18606) — hauteur ET largeur, au même
 * plancher et à la même tolérance que `classerCible`. Pur : le relevé vient du
 * gate, une fois la rangée stable.
 */
export const pucesSousPlancher = (chips, plancher = TAP_FLOOR) =>
  chips.filter((chip) => Math.min(chip.width, chip.height) < plancher - TOLERANCE_SOUS_PIXEL);

/** Le message du gate : quelle puce, à quelle hauteur × largeur — 43,4 px (le seuil) ne se lit pas comme 0 px (pas encore peinte). */
export const resumePucesSousPlancher = (chips, plancher = TAP_FLOOR) => {
  if (chips.length === 0) return 'rangée instable';
  const courtes = pucesSousPlancher(chips, plancher);
  if (courtes.length === 0) return `${chips.length} puces à ${plancher} px au moins`;
  return courtes.map(({ id, label, width, height }) => `${id} (${label}) : ${Number(height.toFixed(2))} × ${Number(width.toFixed(2))} px`).join(', ');
};
