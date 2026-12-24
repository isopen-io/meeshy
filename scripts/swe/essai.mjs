// L'ESSAI D'UN AGENT : écrire un fichier, lancer une commande, rendre la réponse (#26358).
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { agentLocal, ARBRE, Arret, COMMUN, dis, exige, lisDuBac, moteurPret, prepareBac, PRINCIPAL, reglages } from './poste.mjs';

export const essaieAgent = async () => {
  prepareBac();
  if (!existsSync(ARBRE)) exige('git', ['-C', PRINCIPAL, 'worktree', 'add', '-q', '--detach', ARBRE, 'origin/dev']);
  if (!(await moteurPret())) throw new Arret('le modèle ne génère rien');
  mkdirSync(join(ARBRE, '.swe'), { recursive: true });
  rmSync(join(ARBRE, '.swe/essai.txt'), { force: true });
  const debut = Date.now();
  const r = await agentLocal('Lis la première ligne de `bunfig.toml` ou, à défaut, de `package.json`. Écris dans `.swe/essai.txt` le résultat exact de la commande shell `echo $((6*7))`. Termine par la ligne : FINI', { titre: 'essai', delai: 6 * 60_000, trace: join(COMMUN, 'swe/essai.log') });
  const lu = lisDuBac('essai.txt')?.trim();
  const ok = r.code === 0 && lu === '42' && /FINI/.test(r.sortie);
  dis(`${reglages().agent} : ${ok ? 'marche' : 'ÉCHEC'} en ${Math.round((Date.now() - debut) / 1000)} s`);
  if (!ok) throw new Arret(`code ${r.code}, fichier « ${lu} »\n${r.sortie.slice(-1200)}`);
};
