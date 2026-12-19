#!/usr/bin/env node
// CE LOT EST-IL DÉJÀ PRIS ? (#22200)
//
// Rien à voir avec `dev-verte.mjs`, qui juge l'ÉTAT DE LA BASE. Ici la question
// est l'autre moitié du relevé de terrain : quelqu'un d'autre a-t-il déjà
// commencé ce lot ?
//
// POURQUOI IL EXISTE — UNE COLLISION MESURÉE, PAS UNE CRAINTE
//
// Le 2026-12-06, deux sessions ont livré #21946 en parallèle. La première a
// poussé à 02:54, la seconde à 05:52 — avec, à cet instant, une PR ouverte
// depuis 2 h 32 portant `Closes #21946`. `git merge` de leurs deux branches rend
// NEUF conflits, dont le fichier au cœur du lot. Un cycle entier à jeter.
//
// La cause n'est pas l'absence d'outil : `releve-branches-vivantes.mjs` (#5242)
// existe, et il aurait vu le conflit. La cause est une ASYMÉTRIE de forme entre
// deux étapes du même rituel —
//
//   « `dev` est-elle verte ? »     une commande, un code de sortie, citée
//                                  dans CLAUDE.md   → jouée par les DEUX sessions
//   « ce lot est-il pris ? »       une enquête manuelle, en prose, citée
//                                  nulle part       → jouée par UNE sur deux
//
// UNE ÉTAPE SAUTÉE EST INDISCERNABLE D'UNE ÉTAPE PROPRE. C'est la leçon #21126
// du `CLAUDE.md` racine — « une suite sautée est VERTE » — portée au protocole de
// réservation : un relevé non joué ne rougit pas, il rend le silence, et le
// silence a la forme d'une autorisation.
//
// POURQUOI PAR ISSUE, ET PAS SEULEMENT PAR CHEMIN
//
// #5243 exige la décision AVANT la première ligne. À cet instant on connaît son
// numéro d'issue ; on ne connaît pas encore ses chemins. Demander
// `--chemins` revient à deviner le terrain pour pouvoir demander qui l'occupe.
// Ce script part donc de l'issue, et DÉLÈGUE le contenu au relevé par chemins
// quand on les lui donne — les deux substrats, pas l'un à la place de l'autre.
//
// CE QU'IL LIT, ET CE QU'IL REFUSE DE LIRE
//
// Une RÉCLAMATION est un mot-clé de clôture (`Closes #n`, `Fixes #n`,
// `Resolves #n`) dans le corps d'une PR ouverte, ou l'issue en FIN de titre —
// la convention du dépôt (« … (#21946) »). Une simple mention (`Relates to #n`,
// « instruit par #n ») n'en est PAS une : les PR de ce dépôt citent couramment
// trois ou quatre issues voisines, et les compter rendrait l'outil bavard, donc
// ignoré. La frontière est celle de GitHub lui-même.
//
// POURQUOI CE N'EST PAS UN GATE DE CI
//
// Deux PR ouvertes sur une même issue est TOUJOURS un défaut — contrairement à
// la contention de chemins, qui est l'état normal d'un dépôt à vingt sessions.
// Un gate serait donc défendable, et il pourrait ne rougir que la plus RÉCENTE,
// ce qui est #5243 mécanisé. Mais il rendrait rouge une PR dont l'auteur n'a
// rien fait de mal, le temps que l'arbitrage se fasse. Suivi, pas ce lot. Seul
// `--self-test` a sa place en CI : il porte sur l'instrument, pas sur le dépôt.
//
// Sorties : 0 tu peux écrire (libre, ou tu as déclaré le premier), 1 tu cèdes,
// 2 l'outil n'a pas pu lire. Une panne de lecture n'est jamais un verdict.
//
// Usage :
//   node scripts/ci/lot-libre.mjs 21946
//   node scripts/ci/lot-libre.mjs 21946 --moi claude/ma-branche
//   node scripts/ci/lot-libre.mjs 21946 --chemins services/gateway/src/utils --json
//   node scripts/ci/lot-libre.mjs --self-test

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

// Les mots-clés de clôture de GitHub, et eux seuls.
//
// Deux bornes, chacune pour un faux verdict mesuré :
//
//   `(?!\d)`  — sans elle, `Closes #219461` réclamerait #21946.
//   `[*_]*`    — le gabarit de PR du dépôt écrit `- **Closes**: #21946`,
//                et c'est la forme que portait la PR #22179 de la collision
//                qui a motivé cet outil. Seule l'EMPHASE markdown est
//                tolérée entre le mot-clé et le `#`, jamais de la prose :
//                « Closes the door, see #21946 » n'est pas une réclamation.
export const CLOTURE =
  /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b[*_]*[^\S\n]*:?[^\S\n]*#(\d+)(?!\d)/gi;

// CE QUI EST DANS DU CODE EST CITÉ, PAS DÉCLARÉ.
//
// Mesuré sur cet outil lui-même, et c'est le défaut le plus coûteux qu'il
// pouvait avoir : le corps de la PR #22201 — celle qui livre cet outil —
// RACONTE la collision et cite le texte `Closes #21946` dans un passage de
// code. Le balayage y a lu une réclamation, et a rangé sa propre PR parmi les
// prétendantes à #21946.
//
// Toute PR qui PARLE d'une réservation aurait donc été accusée d'en faire une.
// Et un faux positif sur une PR juste coûte la créance de l'outil entier :
// personne ne cède sur un verdict qu'il a déjà vu se tromper.
//
// C'est la forme de la leçon du cycle 239 — *le fixtur d'une garde est du
// SOURCE que les autres balayages lisent* — portée du test à la PROSE : un
// outil qui lit du texte libre doit distinguer ce que le texte DIT de ce qu'il
// MONTRE. Les blocs clôturés d'abord (ils peuvent contenir des accents graves),
// les passages en ligne ensuite.
export const sansCode = (texte) =>
  typeof texte === 'string' ? texte.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`]*`/g, ' ') : '';

export const declareCloture = (texte, issue) => {
  if (typeof texte !== 'string') return false;
  for (const [, n] of sansCode(texte).matchAll(CLOTURE)) if (Number(n) === Number(issue)) return true;
  return false;
};

// La convention du dépôt : l'issue LIVRÉE ferme le titre. Une issue citée au
// milieu est un renvoi, pas une livraison.
export const titreLivre = (titre, issue) => {
  if (typeof titre !== 'string') return false;
  const fin = /\(#(\d+)\)\s*$/.exec(titre);
  return fin !== null && Number(fin[1]) === Number(issue);
};

export const reclame = (pr, issue) =>
  declareCloture(pr?.body, issue) || titreLivre(pr?.title, issue);

// Le plus ANCIEN en tête : c'est l'ordre dans lequel #5243 tranche.
export const reclamations = (prs, issue) =>
  (prs ?? [])
    .filter((pr) => reclame(pr, issue))
    .sort((a, b) => (a.created_at === b.created_at ? a.number - b.number : a.created_at < b.created_at ? -1 : 1));

const nomme = (pr) => `#${pr.number} (${pr.head?.ref ?? 'branche inconnue'}, déclarée ${pr.created_at})`;

export const resume = ({ issue, reclams, moi }) => {
  const liste = reclams ?? [];
  if (liste.length === 0)
    return {
      etat: 'libre',
      code: 0,
      lignes: [`#${issue} : LIBRE — aucune PR ouverte ne la réclame par un mot-clé de clôture ni par son titre.`],
    };

  const premier = liste[0];
  const miennes = moi ? liste.filter((pr) => pr.head?.ref === moi) : [];
  const jeSuisPremier = moi !== null && moi !== undefined && premier.head?.ref === moi;

  const inventaire = liste.map((pr) => `  réclamée par ${nomme(pr)}`);

  if (jeSuisPremier) {
    const autres = liste.filter((pr) => pr.head?.ref !== moi);
    return {
      etat: 'tu gardes',
      code: 0,
      lignes: [
        `#${issue} : TU GARDES — tu as déclaré le premier (${nomme(premier)}).`,
        ...inventaire,
        ...(autres.length > 0
          ? [`${autres.length} autre(s) PR réclame(nt) la même issue APRÈS toi : c'est à elle(s) de céder (#5243).`]
          : []),
      ],
    };
  }

  const aQui = `au profit de ${nomme(premier)}`;
  return {
    etat: moi && miennes.length > 0 ? 'tu cèdes' : 'pris',
    code: 1,
    lignes: [
      moi
        ? `#${issue} : TU CÈDES ${aQui} — elle a déclaré avant toi.`
        : `#${issue} : PRISE — ${liste.length} PR ouverte(s) la réclame(nt). La plus ancienne garde : ${nomme(premier)}.`,
      ...inventaire,
      'Corollaire d\'asymétrie (#5243) : le lot qui n\'a rien écrit cède, et la décision se lit depuis ce que git montre — elle ne se négocie pas.',
    ],
  };
};

const selfTest = () => {
  // --- declareCloture : seul un MOT-CLÉ de clôture est une réclamation ---
  assert.equal(declareCloture('Closes #21946', 21946), true, 'Closes');
  assert.equal(declareCloture('closes #21946', 21946), true, 'minuscules');
  assert.equal(declareCloture('- **Closes**: #21946', 21946), true, 'forme du gabarit de PR du dépôt');
  assert.equal(declareCloture('Fixes #21946', 21946), true, 'Fixes');
  assert.equal(declareCloture('Resolved #21946', 21946), true, 'Resolved');
  assert.equal(declareCloture('Closes the door, see #21946', 21946), false, 'de la PROSE entre le mot-clé et le # n’est pas une réclamation');
  assert.equal(declareCloture('une PR portant `Closes #21946`', 21946), false, 'CITÉ dans un passage de code : raconté, pas déclaré');
  assert.equal(declareCloture('exemple :\n```\nCloses #21946\n```\n', 21946), false, 'cité dans un bloc clôturé');
  assert.equal(declareCloture('ferme vraiment.\n\nCloses #21946', 21946), true, 'hors code, la réclamation tient toujours');
  assert.equal(declareCloture('`Closes #21078` puis Closes #21946', 21946), true, 'un passage cité ne masque pas une vraie déclaration voisine');
  assert.equal(declareCloture('Relates to #21946', 21946), false, 'une RÉFÉRENCE n’est pas une réclamation');
  assert.equal(declareCloture('instruit par #21946', 21946), false, 'une mention de contexte non plus');
  assert.equal(declareCloture('Closes #21946', 21078), false, 'une autre issue ne compte pas');
  assert.equal(declareCloture('Closes #219461', 21946), false, 'pas de préfixe : 219461 n’est pas 21946');
  assert.equal(declareCloture('Closes #2194', 21946), false, 'pas de suffixe non plus');
  assert.equal(declareCloture(null, 21946), false, 'un corps absent ne réclame rien');

  // --- titreLivre : la convention du dépôt met l'issue livrée en fin de titre ---
  assert.equal(titreLivre('La fenêtre des 48 budgets vit dans Redis (#21946)', 21946), true, 'convention du dépôt');
  assert.equal(titreLivre('Le plafond est celui de la grappe', 21946), false, 'titre muet');
  assert.equal(titreLivre('Rend #21946 possible (#22029)', 21946), false, "l'issue LIVRÉE est celle de la fin");

  // --- reclamations : le plus ANCIEN garde, les autres cèdent (#5243) ---
  const prs = [
    { number: 22179, title: 'Le plafond d’un budget Socket.IO (#21946)', body: '- **Closes**: #21946', created_at: '2026-12-06T06:14:17Z', head: { ref: 'claude/exciting-planck-ug6ftu' } },
    { number: 22162, title: 'La fenêtre des 48 budgets (#21946)', body: 'Closes #21946', created_at: '2026-12-06T03:20:28Z', head: { ref: 'claude/exciting-planck-hsesii' } },
    { number: 22029, title: 'Les harnais au double partiel (#22029)', body: 'Relates to #21946', created_at: '2026-12-05T10:00:00Z', head: { ref: 'claude/autre' } },
  ];
  const r = reclamations(prs, 21946);
  assert.deepEqual(r.map((x) => x.number), [22162, 22179], 'deux réclamations, la plus ancienne en tête');
  assert.equal(reclamations(prs, 99999).length, 0, 'issue non réclamée');
  assert.equal(reclamations([], 21946).length, 0, 'aucune PR ouverte');

  // --- resume : le verdict, et SURTOUT qui cède ---
  const libre = resume({ issue: 21946, reclams: [], moi: null });
  assert.equal(libre.code, 0, 'libre');
  assert.match(libre.lignes.join('\n'), /LIBRE/);

  const pris = resume({ issue: 21946, reclams: r, moi: null });
  assert.equal(pris.code, 1, 'pris par quelqu’un');
  assert.match(pris.lignes.join('\n'), /#22162/, 'il nomme le premier déclarant');

  // Je suis le SECOND : je cède, et la sortie le dit sans ambiguïté.
  const second = resume({ issue: 21946, reclams: r, moi: 'claude/exciting-planck-ug6ftu' });
  assert.equal(second.code, 1, 'le second cède');
  assert.match(second.lignes.join('\n'), /TU CÈDES/, 'la décision, pas seulement le fait');
  assert.match(second.lignes.join('\n'), /#22162/, 'au profit de qui');

  // Je suis le PREMIER : la seconde PR est un doublon, mais moi je garde.
  const premier = resume({ issue: 21946, reclams: r, moi: 'claude/exciting-planck-hsesii' });
  assert.equal(premier.code, 0, 'le premier déclarant garde son lot');
  assert.match(premier.lignes.join('\n'), /TU GARDES/);

  // Ma propre PR, seule : ce n'est pas une contention.
  const seul = resume({ issue: 21946, reclams: [r[0]], moi: 'claude/exciting-planck-hsesii' });
  assert.equal(seul.code, 0, 'ma seule réclamation ne me bloque pas');

  // --- #24791 : LE PIRE DES DEUX VERDICTS GAGNE ---
  //
  // Le code du relevé par chemins sortait dans le vide : une contention TROUVÉE
  // sur un chemin, ou une vue partielle du distant, laissait la commande dire
  // « 0 tu écris » parce que le balayage des PR, lui, n'avait rien vu.
  assert.equal(pireCode(0, 0), 0, 'rien nulle part : on écrit');
  assert.equal(pireCode(0, 1), 1, 'une contention de CHEMIN fait céder, même sans PR qui réclame');
  assert.equal(pireCode(1, 0), 1, 'une PR qui réclame fait céder, même sans contention de chemin');
  assert.equal(pireCode(0, 2), 2, 'une vue partielle du distant n\'est PAS une autorisation');
  assert.equal(pireCode(2, 1), 2, 'on ne sait pas domine on cède');

  console.log('lot-libre --self-test : 37 cas tenus, le pire des deux verdicts compris (#24791)');
};

const depot = () => {
  if (process.env.GITHUB_REPOSITORY) return process.env.GITHUB_REPOSITORY;
  const url = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
  const trouve = /[:/]([^/:]+\/[^/]+?)(?:\.git)?$/.exec(url);
  if (trouve === null) throw new Error(`origin illisible : ${url}`);
  return trouve[1];
};

const prsOuvertes = () =>
  JSON.parse(
    execFileSync('gh', ['api', `repos/${depot()}/pulls?state=open&per_page=100`, '--paginate=false'], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    }),
  );

// Le CONTENU, délégué — jamais réimplémenté. `releve-branches-vivantes.mjs`
// porte déjà le piège du squash et celui de la base dépassée ; les refaire ici
// en produirait une jumelle divergente.
const releveChemins = (chemins, { fetch = true } = {}) => {
  const args = ['scripts/releve-branches-vivantes.mjs', ...(fetch ? ['--fetch'] : []), '--chemins', ...chemins];
  try {
    return { sortie: execFileSync('node', args, { encoding: 'utf8', cwd: new URL('../../', import.meta.url).pathname, stdio: ['ignore', 'pipe', 'inherit'] }), code: 0 };
  } catch (error) {
    // UN CODE NON NUL EST SON VERDICT NORMAL, PAS UNE PANNE.
    //
    // `releve-branches-vivantes.mjs` sort non nul précisément quand il TROUVE
    // de la contention — c'est l'information qu'on vient chercher. La première
    // écriture de cette délégation la jetait pour n'afficher qu'« indisponible »,
    // avalant le seul signal qu'elle existe pour relayer. On ne conclut à la
    // panne que si rien n'est venu sur la sortie standard.
    const sortie = error?.stdout?.toString() ?? '';
    const code = typeof error?.status === 'number' ? error.status : 2;
    if (sortie.trim() !== '') return { sortie, code };
    return { sortie: `relevé par chemins indisponible : ${error.message}`, code: 2 };
  }
};

/**
 * **LE PIRE DES DEUX VERDICTS GAGNE** (#24791) — `2` (on ne sait pas) domine
 * `1` (céder), qui domine `0` (écrire). Le relevé par chemins sortait son code
 * dans le vide : `main` rendait celui du balayage des PR, si bien qu'une vue
 * partielle du distant — ou une contention TROUVÉE sur un chemin — laissait la
 * commande dire `0`. Le contrat annoncé (« 0 tu écris · 1 tu cèdes · 2 lecture
 * impossible ») ne portait que sur sa moitié.
 */
export const pireCode = (...codes) => (codes.includes(2) ? 2 : codes.includes(1) ? 1 : 0);

const drapeau = (nom) => {
  const i = process.argv.indexOf(nom);
  return i === -1 ? null : process.argv[i + 1] ?? null;
};

const main = () => {
  const issue = Number(process.argv.slice(2).find((a) => /^\d+$/.test(a)));
  if (!Number.isFinite(issue) || issue <= 0) {
    console.error('usage : node scripts/ci/lot-libre.mjs <issue> [--moi <branche>] [--chemins a b…] [--sans-fetch] [--json]');
    process.exit(2);
  }

  let prs;
  try {
    prs = prsOuvertes();
  } catch (error) {
    console.error(`lecture impossible — ce n'est PAS un verdict : ${error.message}`);
    process.exit(2);
  }

  const i = process.argv.indexOf('--chemins');
  const chemins = i === -1 ? [] : process.argv.slice(i + 1).filter((a) => !a.startsWith('--'));
  const reclams = reclamations(prs, issue);
  const verdict = resume({ issue, reclams, moi: drapeau('--moi') });

  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ issue, ...verdict, reclamations: reclams.map((pr) => ({ number: pr.number, branche: pr.head?.ref, created_at: pr.created_at })) }, null, 2));
  } else {
    for (const ligne of verdict.lignes) console.log(ligne);
    if (chemins.length > 0) {
      console.log('\n— et le CONTENU, par chemins (releve-branches-vivantes.mjs) —');
      const parChemins = releveChemins(chemins, { fetch: !process.argv.includes('--sans-fetch') });
      console.log(parChemins.sortie);
      process.exit(pireCode(verdict.code, parChemins.code));
    }
  }
  process.exit(verdict.code);
};

// LE MODULE DOIT ÊTRE IMPORTABLE SANS S'EXÉCUTER.
//
// Ce bloc n'était pas gardé, et `main()` partait au premier `import` : les
// fonctions pures exportées juste au-dessus — exportées précisément pour être
// relues et réutilisées — ne l'étaient pas en pratique. Trouvé en voulant
// balayer les PR ouvertes avec `reclamations()` depuis un script jetable, qui
// n'a rendu que la ligne d'usage de l'outil. C'est le patron de ses deux
// voisins (`dev-verte.mjs`, `needs-verdict.mjs`).
if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv.includes('--self-test')) {
    selfTest();
    process.exit(0);
  }
  main();
}
