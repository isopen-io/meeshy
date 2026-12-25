// LA BOUCLE : choisir, mener, ranger, recommencer, sans jamais rester bloquée (#26358).
//
// Chaque tour : elle se met à jour depuis dev, suit ses PR, reprend un lot interrompu,
// sinon en choisit un. Un lot qui s'arrête est noté sur ce poste et ne revient pas seul.

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync, statfsSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ordreDesLots } from './regles.mjs';
import { Arret, DEPOT, dis, dossierDe, ecrisEtat, ETATS, exige, gh, ICI, lance, lisEtat, moteurPret, Panne, PRINCIPAL, reglages } from './poste.mjs';

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const PR_EN_ATTENTE = 8;
const DISQUE_MIN = 40e9;
const PAUSE = join(ETATS, 'pause');

const empreinte = () => createHash('sha256').update(
  readdirSync(ICI, { recursive: true }).filter((f) => /\.(mjs|md|json|jsonc)$/.test(f)).sort().map((f) => readFileSync(join(ICI, f), 'utf8')).join('\0'),
).digest('hex');

// Le clone de service suit dev. Il n'est jamais modifié ici : l'avance est toujours directe.
const metsAJour = () => {
  if (!PRINCIPAL.startsWith(join(homedir(), 'MeeshyAuto'))) return;
  exige('git', ['-C', PRINCIPAL, 'fetch', '-q', '--no-tags', 'origin', '+refs/heads/dev:refs/remotes/origin/dev']);
  const r = lance('git', ['-C', PRINCIPAL, 'merge', '-q', '--ff-only', 'origin/dev']);
  if (r.code !== 0) dis(`le clone de service n’avance pas : ${r.sortie.trim().slice(0, 300)}`);
};

const etatLisible = (n) => { try { return lisEtat(n); } catch (e) { return { etape: 'illisible', arret: { raison: `état illisible : ${e.message}` } }; } };
export const lots = () => (existsSync(ETATS) ? readdirSync(ETATS) : []).filter((n) => /^[1-9]\d*$/.test(n)).map((n) => ({ number: Number(n), ...etatLisible(n) }))
  // Un dossier sans branche ni arrêt est un départ manqué : l'issue reste à prendre.
  .filter((l) => l.branche || l.arret);

const issues = () => JSON.parse(gh('api', '--paginate', '--slurp', `repos/${DEPOT}/issues?state=open&per_page=100`)).flat()
  .filter((i) => !i.pull_request)
  .map((i) => ({
    number: i.number, title: i.title, body: i.body ?? '', state: 'OPEN', authorAssociation: i.author_association, labels: i.labels,
    milestone: i.milestone && { title: i.milestone.title, dueOn: i.milestone.due_on },
  }));

const alerte = (texte) => lance('osascript', ['-e', 'on run a', '-e', 'display notification (item 1 of a) with title "Meeshy en autonomie"', '-e', 'end run', texte.slice(0, 180)]);

const note = (numero, raison) => {
  ecrisEtat(numero, { ...lisEtat(numero), arret: { raison: raison.slice(0, 4000), quand: new Date().toISOString() } });
  dis(`#${numero} arrêtée : ${raison}`);
  alerte(`#${numero} s’est arrêtée : ${raison}`);
};

const empechement = () => {
  if (existsSync(PAUSE)) return 'en pause (« reprendre » pour continuer)';
  const { bavail, bsize } = statfsSync(homedir());
  if (bavail * bsize < DISQUE_MIN) {
    // Les produits Xcode du pilote se recompilent : ils partent en premier.
    ['derive', 'derive-suite'].forEach((d) => rmSync(join(homedir(), 'MeeshyAuto', d), { recursive: true, force: true }));
    return 'moins de 40 Go libres';
  }
  const pile = lance('pmset', ['-g', 'batt']).sortie;
  if (/Battery Power/.test(pile) && Number(pile.match(/(\d+)%/)?.[1] ?? 100) < 40) return 'batterie sous 40 %, secteur débranché';
  return null;
};

// Les journaux de launchd ne tournent pas seuls.
const abregeJournaux = () => ['moteur', 'boucle'].map((n) => join(homedir(), 'MeeshyAuto/journaux', `${n}.log`))
  .filter((f) => existsSync(f) && statSync(f).size > 50e6).forEach((f) => truncateSync(f, 0));

const relanceMoteur = () => {
  dis('le modèle ne génère plus : je relance son service');
  lance('launchctl', ['kickstart', '-k', `gui/${process.getuid()}/me.meeshy.swe-moteur`]);
};

export const boucle = async ({ faire, clore, range }) => {
  const depart = empreinte();
  let muet = 0;
  let dit = '';
  let pannes = 0; let malades = 0;
  const attends = async (raison, minutes) => { if (raison !== dit) { dis(raison); if (minutes < 10) alerte(raison); } dit = raison; await pause(minutes * 60_000); };
  for (;;) {
    try {
      const gene = empechement();
      if (gene) { await attends(gene, 5); continue; }
      abregeJournaux();
      metsAJour();
      if (empreinte() !== depart) { dis('nouvelle version du pilote : je redémarre'); return; }
      if (!(await moteurPret())) {
        muet += 1;
        if (muet % 5 === 3) relanceMoteur();
        await attends('le modèle ne répond pas encore', 1);
        continue;
      }
      muet = 0;
      const connus = lots();
      const ouvertes = connus.filter((l) => l.etape === 'ouverte');
      // Une PR que GitHub refuse de lire n'arrête pas les autres.
      ouvertes.forEach((l) => { try { clore(l.number); } catch (e) { dis(`#${l.number} : suivi manqué, ${e.message.slice(0, 200)}`); } });
      const enCours = connus.find((l) => l.etape !== 'ouverte' && l.etape !== 'close' && !l.arret);
      const attente = ouvertes.filter((l) => lisEtat(l.number).etape === 'ouverte').length;
      if (!enCours && attente >= PR_EN_ATTENTE) { await attends(`${attente} PR attendent ta relecture : je n’en ouvre pas d’autre`, 10); continue; }
      const suivante = enCours ?? ordreDesLots(issues(), { choix: reglages().choix, natif: reglages().natif, dejaVus: new Set(connus.map((l) => l.number)) })[0];
      if (!suivante) { await attends('aucune issue prête', 10); continue; }
      dit = '';
      try { await faire(suivante.number); pannes = 0; malades = 0; } catch (e) {
        const duLot = e instanceof Arret && !(e instanceof Panne);
        pannes = duLot ? 0 : pannes + 1;
        if (!duLot && pannes < 3) { await attends(`#${suivante.number}, panne du poste, je réessaie : ${e.message.slice(0, 600)}`, 5); continue; }
        note(suivante.number, duLot || e instanceof Panne ? e.message : `panne du pilote : ${e.stack}`);
        malades = duLot ? 0 : malades + 1;
        pannes = 0;
        // Deux lots de suite tombés sur le poste : ce n'est pas eux. La file attend un humain.
        if (malades >= 2) { malades = 0; metsEnPause(); alerte('deux pannes de suite viennent du Mac : la boucle est en pause'); }
        range(suivante.number);
      }
    } catch (e) { await attends(`tour manqué : ${e.message}`, 2); }
  }
};

export const oublie = (numero) => {
  const { arret, ...reste } = lisEtat(numero);
  ecrisEtat(numero, reste);
  dis(arret ? `#${numero} repartira à l’étape « ${reste.etape} »` : `#${numero} n’était pas arrêtée`);
};
export const metsEnPause = () => { writeFileSync(PAUSE, ''); dis('pause demandée : le lot en cours se termine d’abord'); };
export const reprends = () => { rmSync(PAUSE, { force: true }); dis('la boucle reprend'); };

export const tableau = async () => {
  const r = reglages();
  const service = (nom) => (/state = running/.test(lance('launchctl', ['print', `gui/${process.getuid()}/me.meeshy.swe-${nom}`]).sortie) ? 'en marche' : 'arrêté');
  console.log(`moteur ${service('moteur')} · boucle ${service('boucle')}${existsSync(PAUSE) ? ' (en pause)' : ''}`);
  console.log(`agent ${r.agent} · choix ${r.choix} · fusion ${r.fusion} · natif ${r.natif}\n`);
  const connus = lots();
  if (connus.length === 0) console.log('aucun lot');
  connus.forEach((l) => console.log(`#${l.number}  ${l.arret ? `ARRÊTÉ à « ${l.etape} »` : l.etape}  ${l.url ?? l.branche ?? ''}${l.arret ? `\n        ${l.arret.raison.split('\n')[0].slice(0, 160)}` : ''}`));
  console.log(`\njournaux d’un lot : ${dossierDe(connus[0]?.number ?? 0).replace(/\d+$/, '<issue>')}`);
};
