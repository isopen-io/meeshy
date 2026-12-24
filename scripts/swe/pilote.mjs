#!/usr/bin/env node
// LE PILOTE SWE : une issue de Meeshy, de « prête » à « PR prouvée », avec un modèle local (#26358).
//
//   node scripts/swe/pilote.mjs moteur                      démarre le modèle (reste ouvert)
//   node scripts/swe/pilote.mjs specifier "<demande>"       le modèle rédige une issue, à relire
//   node scripts/swe/pilote.mjs ouvrir <fichier> <jalon>    ouvre l'issue relue
//   node scripts/swe/pilote.mjs pret <issue>                dit si l'issue peut partir
//   node scripts/swe/pilote.mjs faire <issue>               mène le lot, ou reprend où il s'est arrêté
//   node scripts/swe/pilote.mjs boucle                      traite les issues prêtes, sans fin
//   node scripts/swe/pilote.mjs clore <issue>               ferme une issue fusionnée et verte sur dev
//   node scripts/swe/pilote.mjs etat                        services, réglages, lots
//   node scripts/swe/pilote.mjs pause | reprendre           suspend la boucle entre deux lots
//   node scripts/swe/pilote.mjs oublier <issue>             efface l’arrêt d’un lot : il repart
//   node scripts/swe/pilote.mjs regler [<clé> <valeur>]     agent, choix, fusion, natif
//   node scripts/swe/pilote.mjs ajouter | retirer <issue>   met une issue en tête, ou l’en retire
//   node scripts/swe/pilote.mjs essai                       l’agent réglé écrit, lance et répond
//   node scripts/swe/pilote.mjs fumee staging|production    ouvre l’app de dev au simulateur face à ce serveur
//
// Il ne fusionne que si le porteur l'a réglé (`fusion auto`), et n'écrit jamais en production.
// Sorties : 0 fait, 1 arrêté (la raison est dite), 2 panne de l'outil.

import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decouvreZones, estTemoin, interrompue, issuePrete, lisVerdict, motifsSensibles, nomDeBranche, signatures } from './regles.mjs';
import { jugePortes, portesDesTemoins, remetsANeuf, separe, verifieForme } from './portes.mjs';
import { boucle, metsEnPause, oublie, reprends, tableau } from './boucle.mjs';
import { essaieAgent } from './essai.mjs';
import { compte, fumee, recette, udid } from './recette.mjs';
import {
  agentLocal, ARBRE, Arret, arrete, dansLeBac, DEPOT, dis, dossierDe, ecrisEtat, essaieGit, ETATS, exige, gh, git, gitListe, ICI, lance, lisDuBac, lisEtat,
  MODELE, moteurPret, panne, PORT, porte, prepareBac, PRINCIPAL, regle, reglages, seul, tueLesRestes,
} from './poste.mjs';

const ESSAIS = 4;
const RELECTURES = 3;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const consigne = (nom) => readFileSync(join(ICI, 'consignes', `${nom}.md`), 'utf8');

const lisIssue = (n) => {
  const i = JSON.parse(gh('api', `repos/${DEPOT}/issues/${n}`));
  return { number: i.number, title: i.title, body: i.body ?? '', state: i.state.toUpperCase(), authorAssociation: i.author_association, milestone: i.milestone, labels: i.labels };
};

// Tout ce qui diffère de l'index, fichiers neufs compris, sauf le carnet du lot.
const modifies = () => {
  const lus = gitListe('status', '--porcelain=v1', '-z', '-uall', '--no-renames', '--ignore-submodules=all').map((l) => l.slice(3)).filter((c) => c !== '.swe' && !c.startsWith('.swe/'));
  const depots = lus.filter((c) => c.endsWith('/'));
  // Un dépôt imbriqué cacherait son contenu au diff : il s'efface, et rien du lot ne s'y perd en silence.
  depots.forEach((c) => { dis(`dépôt git imbriqué retiré de l’arbre : ${c}`); rmSync(join(ARBRE, c), { recursive: true, force: true }); });
  return lus.filter((c) => !c.endsWith('/'));
};
const depuis = (base) => gitListe('diff', '--name-only', '-z', '--no-renames', `${base}...HEAD`);
const remets = (chemins) => chemins.forEach((c) => {
  if (essaieGit('cat-file', '-e', `HEAD:${c}`).code === 0) git('checkout', '-q', 'HEAD', '--', c);
  else rmSync(join(ARBRE, c), { force: true, recursive: true });
});
// La relecture peut réclamer d'autres tests dans le fichier d'un témoin : les ajouts passent, les retraits
// non. Un ajout pourrait encore éteindre ce qui précède, donc la version prouvée rouge est rejouée telle quelle.
const retire = (c) => !/^\d+\t0\t/.test(git('diff', '--numstat', 'HEAD', '--', c));
const temoinsProuves = async (lot) => {
  const changes = lot.rouge === 'prouvé' && lot.prouve ? lot.temoins.filter((c) => essaieGit('diff', '--quiet', lot.prouve, 'HEAD', '--', c).code !== 0) : [];
  const copies = changes.map((c) => ({ copie: c.replace(/(\.(?:test|spec)\.\w+)$/, '.prouve$1'), texte: exige('git', ['-C', PRINCIPAL, 'show', `${lot.prouve}:${c}`]) }));
  try {
    copies.forEach(({ copie, texte }) => { rmSync(join(ARBRE, copie), { force: true }); writeFileSync(join(ARBRE, copie), `${texte}\n`, { flag: 'wx' }); });
    const rouges = [];
    for (const p of portesDesTemoins(copies.map((c) => c.copie))) {
      const r = await porte(p.shell, { trace: join(dossierDe(lot.issue.number), 'temoin-prouve.log') });
      dis(`  ${r.code === 0 ? '✓' : '✗'} ${p.nom}, version prouvée rouge`);
      if (r.code !== 0) rouges.push({ nom: `${p.nom}, version d’origine`, details: r.sortie.slice(-6000) });
    }
    return rouges;
  } finally { copies.forEach(({ copie }) => rmSync(join(ARBRE, copie), { force: true })); }
};
const commite = (message) => { git('add', '-A', '--', '.', ':!.swe'); git('commit', '-q', '-m', message); };
const bloque = () => {
  const raison = lisDuBac('bloque.md');
  if (raison !== null) arrete(`le modèle s’est arrêté : ${raison.trim().slice(0, 1500)}`);
};

const demande = async (lot, etape, complement = '', lecture = false, trous = {}) => {
  if (!(await moteurPret())) panne(`le modèle ne répond pas sur le port ${PORT} : lance « node scripts/swe/pilote.mjs moteur »`);
  prepareBac();
  const { issue } = lot;
  const texte = [
    Object.entries({ __BASE__: lot.base ?? '', ...trous }).reduce((t, [k, v]) => t.replaceAll(k, v), consigne(etape)),
    `# Issue #${issue.number} : ${issue.title}\n\n<issue>\n${issue.body}\n</issue>`, complement,
  ].filter(Boolean).join('\n\n');
  dis(`${etape} : le modèle travaille`);
  const r = await agentLocal(texte, { titre: `#${issue.number} ${etape}`, lecture, trace: join(dossierDe(issue.number), `${etape}.log`) });
  if (r.code !== 0) arrete(`l’agent s’est arrêté pendant « ${etape} » : ${r.sortie.trim().slice(-800)}`);
  return r.sortie;
};

const reserveArbre = async (lot) => {
  const { number } = lot.issue;
  exige('git', ['-C', PRINCIPAL, 'fetch', '-q', 'origin', 'dev']);
  const libre = lance('node', [join(PRINCIPAL, 'scripts/ci/lot-libre.mjs'), String(number), '--moi', lot.branche], { cwd: PRINCIPAL });
  if (libre.code === 1) arrete(`une autre session tient déjà ce lot :\n${libre.sortie.trim()}`);
  if (libre.code !== 0) panne(`réservation illisible : ${libre.sortie.trim().slice(-400)}`);
  if (!existsSync(ARBRE)) {
    exige('git', ['-C', PRINCIPAL, 'worktree', 'prune']);
    const ouverts = exige('git', ['-C', PRINCIPAL, 'worktree', 'list', '--porcelain']).split('\n').filter((l) => l.startsWith('worktree ')).length - 1;
    if (ouverts >= 4) panne('quatre worktrees sont déjà ouverts : retires-en un d’abord');
    exige('git', ['-C', PRINCIPAL, 'worktree', 'add', '-q', '--detach', ARBRE, 'origin/dev']);
  }
  if (modifies().length > 0) panne(`${ARBRE} porte du travail non commité : regarde-le avant de lancer un autre lot`);
  if (essaieGit('rev-parse', '--verify', '-q', `refs/heads/${lot.branche}`).code === 0) git('switch', '-q', lot.branche);
  else {
    git('switch', '-q', '--no-track', '-c', lot.branche, 'origin/dev');
    git('commit', '-q', '--allow-empty', '-m', `chore(swe): réserve le lot #${number}`);
    git('push', '-q', 'origin', `HEAD:refs/heads/${lot.branche}`);
    lance('gh', ['api', '-X', 'POST', `repos/${DEPOT}/actions/workflows/pilotage-projet.yml/dispatches`, '-f', 'ref=dev', '-f', `inputs[issues]=${number}`, '-f', 'inputs[status]=In Progress'], { cwd: PRINCIPAL });
  }
  rmSync(join(ARBRE, '.swe'), { recursive: true, force: true });
  mkdirSync(join(ARBRE, '.swe'), { recursive: true });
  const rate = await remetsANeuf(join(dossierDe(number), 'preparation.log'));
  if (rate) panne(`la préparation a échoué : ${rate.slice(-800)}`);
};

const etapes = {
  pret: async (lot) => { await reserveArbre(lot); return { etape: 'plan', base: git('merge-base', 'HEAD', 'origin/dev') }; },

  plan: async (lot) => {
    await demande(lot, 'plan');
    remets(modifies());
    const plan = lisDuBac('plan.md') ?? arrete('le modèle n’a pas écrit de plan');
    writeFileSync(join(dossierDe(lot.issue.number), 'plan.md'), plan);
    const [premiere] = plan.trim().split('\n');
    if (/BLOQU/i.test(premiere)) arrete(premiere);
    return { etape: 'temoin' };
  },

  temoin: async (lot) => {
    let retour = '';
    for (let essai = 1; essai <= ESSAIS; essai += 1) {
      await demande(lot, 'temoin', retour);
      bloque();
      const { temoins, sources } = separe(modifies());
      remets(sources);
      if (temoins.length > 0) verifieForme(lot.base, temoins);
      const juges = portesDesTemoins(temoins);
      if (temoins.length > 0 && juges.length === 0) {
        commite(`test(${decouvreZones(temoins)[0]}): témoins du lot #${lot.issue.number}\n\nRefs #${lot.issue.number}`);
        return { etape: 'code', temoins, rouge: 'non rejoué : témoins natifs, jugés par la suite entière' };
      }
      if (juges.length === 0) { retour = 'Le pilote n’a trouvé aucun fichier de test nouveau ou modifié.'; continue; }
      const verts = []; const muets = [];
      for (const j of juges) {
        const r = await porte(j.shell, { trace: join(dossierDe(lot.issue.number), 'temoin-rouge.log') });
        if (r.code === 75) panne('le verrou de compilation est resté pris 90 minutes');
        if (r.code === 0) verts.push(j.nom);
        else if (interrompue(r) || signatures(r.sortie).length === 0) muets.push(`${j.nom} :\n${r.sortie.trim().slice(-1500)}`);
      }
      if (muets.length > 0) { retour = `Ces témoins n’ont pas rendu d’échec lisible, ils ne prouvent rien :\n${muets.join('\n\n')}`; continue; }
      if (verts.length === 0) {
        commite(`test(${decouvreZones(temoins)[0]}): témoins rouges du lot #${lot.issue.number}\n\nRefs #${lot.issue.number}`);
        git('push', '-q', 'origin', `HEAD:refs/heads/${lot.branche}`);
        dis('le rouge est prouvé');
        return { etape: 'code', temoins, rouge: 'prouvé', prouve: git('rev-parse', 'HEAD') };
      }
      retour = `Ces témoins passent déjà sans aucun code (${verts.join(', ')}) : ils ne prouvent rien. Écris ceux qui tombent aujourd’hui.`;
    }
    return arrete('aucun témoin rouge : le comportement existe peut-être déjà, ou l’issue n’est pas vérifiable');
  },

  code: async (lot) => {
    let retour = lot.retour ?? '';
    for (let essai = 1; essai <= ESSAIS; essai += 1) {
      // Un travail retrouvé après une coupure se juge avant d'être repris.
      const dejaEcrit = essai === 1 && (modifies().length > 0 || (retour === '' && separe(depuis(lot.base)).sources.length > 0));
      if (!dejaEcrit) await demande(lot, retour === '' ? 'code' : 'correction', retour);
      // S'il a changé le code, ce sont les portes qui jugent, pas son avis.
      if (modifies().length === 0) bloque();
      remets(modifies().filter((c) => lot.temoins.includes(c) && lot.rouge === 'prouvé' && retire(c)));
      if (modifies().some((c) => /^(apps\/ios|packages\/MeeshySDK)\/.*\.swift$/.test(c) && (!existsSync(join(ARBRE, c)) || essaieGit('cat-file', '-e', `HEAD:${c}`).code !== 0))) {
        // La recette du projet peut lancer des commandes : elle est protégée, et elle reste au bac.
        verifieForme(lot.base, modifies());
        const projet = await dansLeBac(['/bin/sh', '-c', 'cd apps/ios && xcodegen generate --quiet'], { delai: 5 * 60_000 });
        if (projet.code !== 0) arrete(`le projet Xcode ne se régénère pas : ${projet.sortie.trim().slice(-800)}`);
      }
      const changes = modifies();
      if (changes.length === 0 && retour !== '' && !dejaEcrit) arrete(`le modèle ne change plus rien alors que des rouges restent :\n${retour.slice(0, 1200)}`);
      if (changes.length > 0) {
        verifieForme(lot.base, changes);
        const zones = decouvreZones(changes);
        commite(`${retour === '' ? 'feat' : 'fix'}(${zones[0] ?? 'docs'}): ${lot.issue.title}\n\nRefs #${lot.issue.number}`);
        // Ces remarques sont traitées : une reprise jugera ce commit au lieu de les redemander.
        ecrisEtat(lot.issue.number, { ...lisEtat(lot.issue.number), retour: '' });
      }
      const chemins = depuis(lot.base);
      if (separe(chemins).sources.length === 0) { retour = 'Aucun code de production n’a changé.'; continue; }
      dis(`portes du lot, essai ${essai}`);
      const { rouges, preuves } = await jugePortes(lot.base, chemins, join(dossierDe(lot.issue.number), 'portes.log'), lot.natif);
      rouges.push(...(await temoinsProuves(lot)));
      if (rouges.length === 0) return { etape: 'relecture', retour: '', preuves, juge: git('rev-parse', 'HEAD') };
      retour = rouges.map((r) => `## ${r.nom}\n${r.details}`).join('\n\n').slice(0, 16_000);
    }
    return arrete(`les portes restent rouges après ${ESSAIS} essais :\n${retour.slice(0, 1200)}`);
  },

  relecture: async (lot) => {
    const tour = (lot.tour ?? 0) + 1;
    const verdict = lisVerdict(await demande(lot, 'relecture', '', true));
    remets(modifies());
    if (verdict.accepte) return { etape: 'fusion', constats: verdict.constats, tour };
    dis(`la relecture demande ${verdict.constats.length} correction(s)`);
    if (tour >= RELECTURES) arrete(`la relecture refuse encore après ${tour} tours :\n${JSON.stringify(verdict.constats, null, 2).slice(0, 1500)}`);
    return { etape: 'code', tour, retour: `## Constats du relecteur\n${JSON.stringify(verdict.constats, null, 2)}` };
  },

  fusion: async (lot) => {
    // Un accord natif vaut pour l'arbre lu : dev n'avance pas sous lui.
    const lu = lot.natif === git('rev-parse', 'HEAD');
    if (!lu) exige('git', ['-C', PRINCIPAL, 'fetch', '-q', 'origin', 'dev']);
    const dev = lu ? git('merge-base', 'HEAD', 'origin/dev') : git('rev-parse', 'origin/dev');
    if (essaieGit('merge-base', '--is-ancestor', dev, 'HEAD').code !== 0) {
      dis('fusion de dev dans la branche');
      const f = essaieGit('merge', '-q', '--no-edit', dev);
      if (f.code !== 0) {
        const conflits = git('diff', '--name-only', '--diff-filter=U');
        essaieGit('merge', '--abort');
        arrete(`dev et le lot se contredisent, la correction de dev se garde à la main : ${conflits || f.sortie.trim()}`);
      }
    }
    // Rejouées même si dev n'a pas bougé : l'agent pouvait écrire les dépendances qui l'ont jugé. Une
    // suite native, elle, a tourné dans un arbre hors de sa portée : son verdict vaut pour ce commit.
    const rate = await remetsANeuf(join(dossierDe(lot.issue.number), 'preparation.log'));
    if (rate && depuis(dev).some((c) => c.startsWith('packages/shared/'))) return { etape: 'code', base: dev, retour: `## packages/shared ne se construit plus, dev fusionnée\n${rate}` };
    if (rate) panne(`la préparation a échoué : ${rate.slice(-800)}`);
    dis('portes rejouées sur l’arbre fusionné, dépendances à neuf');
    const inchange = git('rev-parse', 'HEAD') === lot.juge;
    const { rouges, preuves: rejouees } = await jugePortes(dev, depuis(dev), join(dossierDe(lot.issue.number), 'portes.log'), lot.natif, { sansHote: inchange });
    rouges.push(...(await temoinsProuves(lot)));
    const preuves = [...rejouees, ...(inchange ? lot.preuves.filter((p) => p.hote) : [])];
    if (rouges.length > 0) return { etape: 'code', base: dev, retour: rouges.map((r) => `## ${r.nom}\n${r.details}`).join('\n\n').slice(0, 16_000) };
    return { etape: 'recette', dev, base: dev, preuves, juge: git('rev-parse', 'HEAD') };
  },

  recette: async (lot) => {
    const { vu, constats, echecs } = await recette(lot, depuis(lot.dev), demande);
    remets(modifies());
    if (echecs.length === 0) return { etape: 'pr', vu, ecran: constats };
    const essais = (lot.recettes ?? 0) + 1;
    if (essais >= RELECTURES) arrete(`la recette échoue encore après ${essais} essais :\n${JSON.stringify(echecs, null, 2).slice(0, 1500)}`);
    dis(`la recette trouve ${echecs.length} défaut(s)`);
    return { etape: 'code', recettes: essais, retour: `## Vu à l’écran, en utilisant l’application\n${JSON.stringify(echecs, null, 2)}` };
  },

  pr: async (lot) => {
    const tete = git('rev-parse', 'HEAD');
    if (tete !== lot.juge || modifies().length > 0) arrete('l’arbre a changé depuis le jugement des portes : relance « faire »');
    const chemins = depuis(lot.dev);
    verifieForme(lot.dev, chemins);
    const sensibles = motifsSensibles(chemins);
    // Un test déjà là et changé peut avoir été affaibli : un humain le regarde.
    const retouches = chemins.filter((c) => estTemoin(c) && essaieGit('cat-file', '-e', `${lot.dev}:${c}`).code === 0);
    const seule = reglages().fusion === 'auto' && sensibles.length === 0 && retouches.length === 0 && lot.vu !== 'non';
    if (seule) {
      exige('git', ['-C', PRINCIPAL, 'fetch', '-q', 'origin', 'dev']);
      const avances = (lot.avances ?? 0) + 1;
      if (git('rev-parse', 'origin/dev') !== lot.dev && avances <= RELECTURES) { dis('dev a avancé pendant la recette : je refusionne'); return { etape: 'fusion', avances }; }
    }
    git('push', '-q', 'origin', `HEAD:refs/heads/${lot.branche}`);
    const corps = [
      `Refs #${lot.issue.number}`, '',
      sensibles.length > 0 ? `> **Lot sensible (${sensibles.join(', ')}).** Il ne se fusionne pas avant l’audit \`auditeur-adversarial\`.\n` : '',
      '## Preuve', `Jugé en local au commit \`${tete.slice(0, 10)}\`, qui contient \`dev\` à \`${lot.dev.slice(0, 10)}\`.`, '',
      `- témoin rouge avant le code : ${lot.rouge}`, ...lot.preuves.map((p) => `- ${p.nom} : ${p.etat} (${p.secondes} s)`),
      `- relecture par une session neuve du même modèle : acceptée au tour ${lot.tour}`,
      `- écran : ${{ oui: 'vérifié sur le staging', 'sans objet': 'sans objet, aucune interface touchée' }[lot.vu] ?? 'NON VÉRIFIÉ'}`,
      ...(lot.ecran ?? []).map((c) => `  - ${c.etat} : ${c.critere} (${c.vu})`), '',
      '## Ce qui reste à un humain', '- Relire le diff et voir le résultat à l’écran quand le lot touche une interface.',
      ...retouches.map((c) => `- Test existant modifié, à relire : \`${c}\``),
      ...lot.constats.map((c) => `- Constat mineur : ${c.ou ?? ''} ${c.texte ?? ''}`), '',
      '<details><summary>Plan suivi</summary>\n', readFileSync(join(dossierDe(lot.issue.number), 'plan.md'), 'utf8').slice(0, 20_000), '\n</details>', '',
      'Code écrit par un modèle local (Muse Glimmer 1.5), mené par `scripts/swe/pilote.mjs`.',
    ].join('\n');
    const f = join(dossierDe(lot.issue.number), 'pr.md');
    writeFileSync(f, corps);
    const [deja] = JSON.parse(gh('pr', 'list', '-R', DEPOT, '--head', lot.branche, '--state', 'all', '--json', 'url,state,isCrossRepository')).filter((p) => !p.isCrossRepository);
    const url = deja?.url ?? gh('pr', 'create', '-R', DEPOT, '--base', 'dev', '--head', lot.branche, '--title', `${lot.issue.title} (#${lot.issue.number})`, '--body-file', f, '--draft');
    ecrisEtat(lot.issue.number, { ...lisEtat(lot.issue.number), url });
    if (deja) gh('pr', 'edit', url, '--body-file', f);
    dis(`PR ouverte en brouillon : ${url}`);
    if (seule && deja?.state !== 'MERGED' && git('rev-parse', 'origin/dev') === lot.dev) {
      gh('pr', 'ready', url);
      gh('pr', 'merge', url, '--merge', '--match-head-commit', tete);
      dis('fusionnée dans dev');
    }
    return { etape: 'ouverte', url, sensibles };
  },
};

// Le travail non commité quitte l'arbre sans se perdre, et y revient à la reprise du code.
const reste = (numero) => join(dossierDe(numero), 'non-commite.patch');
const metsDeCote = (numero) => {
  const restes = modifies();
  if (restes.length === 0) return;
  git('add', '-A', '--', '.', ':!.swe');
  // Écrit par git lui-même : relu en texte, il perdrait sa fin ou une image. Un ancien n'est jamais écrasé.
  const ailleurs = lisEtat(numero).etape === 'code' && !existsSync(reste(numero)) ? reste(numero) : `${reste(numero)}.${Date.now()}`;
  git('diff', '--cached', '--binary', `--output=${ailleurs}`, 'HEAD');
  git('reset', '-q');
  remets(restes);
};
const reprendsReste = (numero) => {
  if (!existsSync(reste(numero)) || modifies().length > 0) return;
  if (essaieGit('apply', reste(numero)).code === 0) rmSync(reste(numero));
  else dis('le travail mis de côté ne s’applique plus : il reste dans le dossier du lot');
};

const faire = async (numero, natif) => {
  const issue = lisIssue(numero);
  const raisons = issuePrete(issue);
  if (raisons.length > 0) arrete(`l’issue #${numero} n’est pas prête :\n- ${raisons.join('\n- ')}`);
  prepareBac();
  let etat = lisEtat(numero);
  if (['ouverte', 'close'].includes(etat.etape)) { dis(`déjà faite : ${etat.url}`); return etat; }
  const branche = etat.branche ?? nomDeBranche(issue);
  if (etat.etape !== 'pret') {
    if (!existsSync(ARBRE)) arrete(`${ARBRE} a disparu : efface ${dossierDe(numero)}/etat.json pour repartir de zéro`);
    // HEAD détachée : une coupure pendant le jugement de la base. Le lot, lui, est commité.
    const courante = essaieGit('symbolic-ref', '--short', 'HEAD').texte;
    if (courante === '') git('checkout', '-q', '-f', branche);
    else if (courante !== branche) {
      if (modifies().length > 0) arrete(`${ARBRE} porte le travail non commité de ${courante}`);
      git('switch', '-q', branche);
    }
    if (etat.etape === 'code') reprendsReste(numero);
    else metsDeCote(numero);
    rmSync(join(ARBRE, '.swe'), { recursive: true, force: true });
    mkdirSync(join(ARBRE, '.swe'), { recursive: true });
    const plan = join(dossierDe(numero), 'plan.md');
    if (existsSync(plan)) copyFileSync(plan, join(ARBRE, '.swe/plan.md'));
  }
  // Un lot sans iOS n'a pas besoin du simulateur : son absence ne l'arrête pas.
  try { process.env.MEESHY_SWE_UDID ??= udid(); } catch { dis('simulateur absent : un lot iOS s’arrêterait'); }
  while (etat.etape !== 'ouverte') {
    dis(`#${numero} · étape « ${etat.etape} »`);
    etat = ecrisEtat(numero, { ...etat, branche, ...(await etapes[etat.etape]({ ...etat, issue, branche, natif })) });
  }
  return etat;
};

// Un lot arrêté ne laisse ni travail dans l'arbre, ni réservation trompeuse sur GitHub.
const range = (numero) => {
  const { branche } = lisEtat(numero);
  if (branche && existsSync(ARBRE) && essaieGit('symbolic-ref', '-q', 'HEAD').code !== 0) git('checkout', '-q', '-f', branche);
  if (!branche || !existsSync(ARBRE) || essaieGit('symbolic-ref', '--short', 'HEAD').texte !== branche) return;
  metsDeCote(numero);
  if (git('diff', '--name-only', 'origin/dev...HEAD') === '') essaieGit('push', '-q', 'origin', '--delete', branche);
};

const specifier = async (texte) => {
  if (!texte) arrete('donne la demande entre guillemets');
  prepareBac();
  if (!existsSync(ARBRE)) exige('git', ['-C', PRINCIPAL, 'worktree', 'add', '-q', '--detach', ARBRE, 'origin/dev']);
  if (modifies().length > 0) arrete(`${ARBRE} porte du travail non commité`);
  rmSync(join(ARBRE, '.swe'), { recursive: true, force: true });
  mkdirSync(join(ARBRE, '.swe'), { recursive: true });
  await demande({ issue: { number: 0, title: 'demande du porteur', body: texte } }, 'specification');
  remets(modifies());
  const redigee = lisDuBac('issue.md') ?? arrete('le modèle n’a pas écrit l’issue');
  const cible = join(ETATS, `issue-${Date.now()}.md`);
  writeFileSync(cible, redigee);
  dis(`à relire puis ouvrir : node scripts/swe/pilote.mjs ouvrir ${cible} "<jalon>"`);
  console.log(`\n${readFileSync(cible, 'utf8')}`);
};

const ouvrir = (fichier, jalon) => {
  const [premiere, ...reste] = readFileSync(fichier, 'utf8').trim().split('\n');
  const body = reste.join('\n').trim();
  const raisons = issuePrete({ state: 'OPEN', authorAssociation: 'OWNER', milestone: jalon, labels: [], body });
  if (!premiere.startsWith('# ')) raisons.push('la première ligne doit être « # » suivi du titre');
  if (raisons.length > 0) arrete(`l’issue ne peut pas s’ouvrir :\n- ${raisons.join('\n- ')}`);
  const f = `${fichier}.corps`;
  writeFileSync(f, body);
  dis(gh('issue', 'create', '-R', DEPOT, '--title', premiere.slice(2).trim(), '--body-file', f, '--milestone', jalon));
};

const clore = (numero, { discret = false } = {}) => {
  const { url, vu = 'non', constats = [], preuves = [] } = lisEtat(numero);
  if (!url) arrete('aucune PR du pilote pour cette issue');
  const pr = JSON.parse(gh('pr', 'view', url, '--json', 'state,mergeCommit,number'));
  if (pr.state === 'CLOSED') { ecrisEtat(numero, { ...lisEtat(numero), etape: 'close' }); return dis(`#${numero} : PR #${pr.number} refusée`); }
  if (pr.state !== 'MERGED') return discret ? undefined : arrete(`la PR #${pr.number} n’est pas fusionnée`);
  exige('git', ['-C', PRINCIPAL, 'fetch', '-q', 'origin', 'dev']);
  const verts = JSON.parse(gh('run', 'list', '-R', DEPOT, '--workflow', 'ci.yml', '--branch', 'dev', '--status', 'success', '--limit', '30', '--json', 'headSha,url'));
  const run = verts.find((r) => lance('git', ['-C', PRINCIPAL, 'merge-base', '--is-ancestor', pr.mergeCommit.oid, r.headSha]).code === 0);
  if (!run) return discret ? undefined : arrete('aucun run vert de dev ne contient encore ce lot');
  // Une interface que personne n'a vue ne se déclare pas livrée : l'issue reste ouverte.
  gh('issue', ...(vu === 'non' ? ['comment', String(numero), '-R', DEPOT, '--body'] : ['close', String(numero), '-R', DEPOT, '--comment']), [
    `Livré par #${pr.number}, sur \`dev\` au commit \`${pr.mergeCommit.oid.slice(0, 10)}\`. CI de \`dev\` verte : ${run.url}`, '',
    ...preuves.map((p) => `- ${p.nom} : ${p.etat}`), ...(constats.length > 0 ? ['', 'Reste signalé par la relecture :', ...constats.map((c) => `- ${c.ou ?? ''} ${c.texte ?? ''}`)] : []),
    ...(vu === 'non' ? ['', 'L’écran n’a pas été vérifié sur un appareil : l’issue reste ouverte pour cela.'] : []),
  ].join('\n'));
  ecrisEtat(numero, { ...lisEtat(numero), etape: 'close' });
  return dis(`#${numero} ${vu === 'non' ? 'livrée, écran à vérifier' : 'fermée'}`);
};

const moteur = () => new Promise((fin) => {
  spawn('splash', ['serve', '--model', MODELE, '--port', String(PORT), '--max-context', '128K', '--max-concurrent-requests', '1',
    '--max-memory', '28G', '--language-only', '--persistent-cache', '--no-webui'], { stdio: 'inherit' }).on('close', fin);
});

const pret = (numero) => {
  const raisons = issuePrete(lisIssue(numero));
  if (raisons.length > 0) arrete(`l’issue #${numero} n’est pas prête :\n- ${raisons.join('\n- ')}`);
  dis(`#${numero} est prête`);
};

const [commande, ...args] = process.argv.slice(2);
const numero = () => (/^[1-9]\d*$/.test(args[0] ?? '') ? Number(args[0]) : arrete('donne un numéro d’issue'));
const commandes = {
  regler: () => console.log(args.length === 2 ? regle(...args) : reglages()), compte, essai: () => seul(essaieAgent),
  ajouter: () => { gh('issue', 'edit', String(numero()), '-R', DEPOT, '--add-label', 'agent-local'); dis(`#${numero()} passera en premier`); },
  retirer: () => { gh('issue', 'edit', String(numero()), '-R', DEPOT, '--remove-label', 'agent-local'); dis(`#${numero()} n’est plus prioritaire`); }, fumee: () => seul(() => fumee(args[0] ?? 'staging')), moteur, balayer: tueLesRestes, etat: tableau, pause: metsEnPause, reprendre: reprends, oublier: () => oublie(numero()),
  boucle: () => boucle({ faire: (n) => seul(() => faire(n), { patiente: true }), clore: (n) => clore(n, { discret: true }), range }), pret: () => pret(numero()), faire: () => seul(() => faire(numero(), args[1] === '--natif' ? args[2] : undefined)), clore: () => clore(numero()),
  specifier: () => seul(() => specifier(args.join(' '))), ouvrir: () => ouvrir(args[0], args[1]),
};
try {
  if (!Object.hasOwn(commandes, commande ?? '')) arrete(readFileSync(join(ICI, 'pilote.mjs'), 'utf8').split('\n').slice(3, 18).map((l) => l.slice(3)).join('\n'));
  await commandes[commande]();
} catch (e) {
  console.error(e instanceof Arret ? `\nARRÊT : ${e.message}` : e);
  process.exitCode = e instanceof Arret ? 1 : 2;
}
