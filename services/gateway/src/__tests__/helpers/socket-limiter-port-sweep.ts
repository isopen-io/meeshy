/**
 * LE BALAYAGE DES PORTS DE `SocketRateLimiter` DANS LA PRODUCTION DE LA
 * PASSERELLE (#22274).
 *
 * ## La question, et en quoi elle diffère de celle de son aîné
 *
 * `socket-limiter-double-sweep` (#22029) demande « ce DOUBLE dérive-t-il sa
 * complétude ? ». Celui-ci demande **« ce PORT déclare-t-il ce qu'il
 * utilise ? »** — une question sur la production, pas sur un harnais.
 *
 * Ce n'est pas la même question posée deux fois, et c'est #22161 qui l'a
 * montré en se trompant de niveau. Il avait relevé quinze littéraux de test
 * `rateLimiter: { checkLimit: async () => true }` et conclu qu'ils
 * réénuméraient la surface d'une classe à sept méthodes. Mesuré, leurs
 * dépendances déclarent `Pick<SocketRateLimiter, 'checkLimit'>` : le littéral
 * est **COMPLET contre son contrat**, et le convertir à un double de sept
 * méthodes aurait remplacé une narrowness délibérée par du bruit.
 *
 * ## Pourquoi la LARGEUR du port est la propriété à garder
 *
 * Parce qu'elle décide du CODE D'ERREUR que le compilateur rend à un double
 * partiel, et que le seul typecheck des fichiers de test en muselle quatre.
 *
 * | méthodes manquantes au double | code rendu | muselé par le gate A (#6160) |
 * |---|---|---|
 * | 1 | `TS2741` | non — **VU** |
 * | 2 ou 3 | `TS2739` | non — **VU** |
 * | 4 et plus | `TS2740` | **OUI — MUET** |
 *
 * `CODES_MUETS` de `tsc-never-loaded-tests-ratchet.test.ts` vaut
 * `{TS2322, TS2339, TS2345, TS2740}`, et ts-jest ne typecheque plus rien
 * depuis #10203 (`isolatedModules`). Le gate A est donc le SEUL typecheck des
 * tests, et il est aveugle exactement au-delà de trois méthodes manquantes.
 *
 * > **Un port qui déclare plus large que son usage convertit une erreur de
 * > COMPILATION en panne d'EXÉCUTION.** Contre `Pick<…, 'checkLimit'>`, faire
 * > passer un corps à `spend` exige d'élargir le `Pick`, et chaque double rend
 * > alors `TS2741` — vu, mesuré en situ : le compte du gate A passe de 76 à 78.
 * > Contre la classe entière, le même changement ne touche AUCUNE déclaration :
 * > zéro erreur, et #21946 a fait tomber onze doubles au runtime.
 *
 * La muselière n'est pas le défaut à retirer — compter `TS2740` ferait du gate
 * A un cliquet sur 14 000+ diagnostics de mocks partiels, ce que #6160 a
 * instruit et refusé. **La réparation est la largeur du port.**
 *
 * ## Ce que ce balayage NE garde pas
 *
 * - **Un cast d'objet de dépendances.** `as unknown as CallClientReportDeps`
 *   annule le port quelle que soit sa largeur ; aucune déclaration ne porte
 *   jusque-là. C'est une classe distincte, et elle reste ouverte.
 * - **Un champ sans ANNOTATION.** `private rateLimiter = getSocketRateLimiter()`
 *   (`CallEventsHandler`) tient le singleton réel par inférence. Ce n'est pas un
 *   port : rien ne s'y injecte, et mesuré, aucune suite ne le double. Le
 *   balayage lit des déclarations, pas des inférences, et il le dit plutôt que
 *   de deviner.
 *
 * @module socket-limiter-port-sweep
 */
import { readdirSync, readFileSync } from 'node:fs';
import { relative, resolve as resolvePath } from 'node:path';

/**
 * Les formes que `SocketRateLimiter` prend dans une déclaration, et ce que
 * chacune engage.
 *
 * Les quatre premières sont légitimes PAR RÔLE, pas par fichier : une fabrique
 * doit rendre la classe entière, un porteur de singleton doit la tenir, une
 * instanciation la crée. Seule `port-large` est une CONSOMMATION qui déclare
 * plus que son usage.
 */
export type FormePort =
  | 'port-narrow'
  | 'port-large'
  | 'fabrique'
  | 'singleton'
  | 'instanciation';

export type SitePort = {
  readonly fichier: string;
  readonly ligne: number;
  readonly texte: string;
  readonly forme: FormePort;
};

/**
 * Le nom NU, c'est-à-dire non précédé ni suivi d'un caractère d'identifiant.
 *
 * Sans cette borne, `getSocketRateLimiter` compte comme une mention de la
 * classe — il la CONTIENT en sous-chaîne — et la fabrique se classait
 * elle-même en port large (mesuré au premier rouge de ce balayage). Une
 * sous-chaîne n'est pas une référence de type.
 */
const NOM_NU = /(?<![A-Za-z0-9_$])SocketRateLimiter(?![A-Za-z0-9_$])/;

/**
 * Le source DÉPOUILLÉ de ses commentaires, de ses chaînes et de ses
 * déclarations d'import.
 *
 * Les trois sont nécessaires, et chacune a son contre-exemple dans le dépôt :
 * l'en-tête de `socket-rate-limiter.ts` NOMME la classe en prose, son
 * `logger.info` la nomme dans une chaîne, et seize fichiers l'importent. Sans
 * dépouillement, le balayage rendrait surtout les commentaires des cycles
 * précédents — ce que le `CLAUDE.md` de la passerelle nomme déjà pour le
 * balayage des schémas de réponse.
 *
 * Les lignes sont PRÉSERVÉES (remplacées par du vide, jamais supprimées) pour
 * qu'un numéro de ligne rendu désigne bien la ligne du fichier.
 */
export function depouiller(source: string): string {
  const sansBlocs = source.replace(/\/\*[\s\S]*?\*\//g, (bloc) => bloc.replace(/[^\n]/g, ' '));
  const sansImports = sansBlocs.replace(/^import[\s\S]*?from\s*['"][^'"]*['"];?/gm, (bloc) =>
    bloc.replace(/[^\n]/g, ' ')
  );
  return sansImports
    .split('\n')
    .map((ligne) =>
      ligne
        .replace(/\/\/.*$/, '')
        .replace(/'[^']*'/g, "''")
        .replace(/"[^"]*"/g, '""')
        .replace(/`[^`]*`/g, '``')
    )
    .join('\n');
}

/**
 * La forme d'UNE ligne déjà dépouillée, ou `null` si elle ne nomme pas la
 * classe.
 *
 * ## L'ordre cherche le DÉFAUT, il ne reconnaît pas d'abord le conforme
 *
 * C'est la leçon que #22029 a payée par une mutation : son premier jet rendait
 * `conforme` dès qu'il voyait le helper, AVANT de chercher la réénumération,
 * si bien que le défaut passait par le point d'extension qu'il venait
 * d'ouvrir. Ici la méthode est donc SOUSTRACTIVE — on retire de la ligne
 * chaque forme légitime, puis on regarde si le nom survit. Une ligne qui porte
 * un `Pick<>` ET un port large rend donc `port-large`, et non `port-narrow`.
 */
export function formeDeDeclaration(ligne: string): FormePort | null {
  // La forme indirecte passe AVANT la borne de nom nu, et c'est son propre
  // témoin qui l'a montré : `ReturnType<typeof getSocketRateLimiter>` ne porte
  // AUCUNE occurrence nue de `SocketRateLimiter` — le nom n'y est qu'en
  // sous-chaîne de la fabrique. La borne, posée d'abord, rejetait donc la seule
  // forme qui a réellement cassé #21946.
  if (/ReturnType<\s*typeof\s+getSocketRateLimiter\s*>/.test(ligne)) return 'port-large';
  if (!NOM_NU.test(ligne)) return null;

  let reste = ligne;
  const vuNarrow = /Pick<\s*SocketRateLimiter\s*,/.test(reste);
  reste = reste.replace(/Pick<\s*SocketRateLimiter\s*,[^>]*>/g, '«narrow»');
  const vuInstanciation = /new\s+SocketRateLimiter\s*\(/.test(reste);
  reste = reste.replace(/new\s+SocketRateLimiter\s*\(/g, '«new»(');
  // La FABRIQUE : une annotation de retour. C'est le seul endroit du dépôt qui
  // DOIT rendre la classe entière — `getSocketRateLimiter` est le producteur du
  // singleton, et le narrower reviendrait à cacher la classe à ses propres
  // consommateurs légitimes.
  const vuFabrique = /\)\s*:\s*SocketRateLimiter\b/.test(reste);
  reste = reste.replace(/\)\s*:\s*SocketRateLimiter\b/g, '): «fabrique»');
  // Le PORTEUR du singleton : une variable nullable de module. Elle TIENT
  // l'instance, elle ne la reçoit de personne — aucun double ne s'y injecte.
  const vuSingleton = /:\s*SocketRateLimiter\s*\|\s*null\b/.test(reste);
  reste = reste.replace(/:\s*SocketRateLimiter\s*\|\s*null\b/g, ': «singleton»');
  reste = reste.replace(/export\s+class\s+SocketRateLimiter\b/g, 'export class «classe»');

  if (NOM_NU.test(reste)) return 'port-large';
  if (vuNarrow) return 'port-narrow';
  if (vuFabrique) return 'fabrique';
  if (vuSingleton) return 'singleton';
  if (vuInstanciation) return 'instanciation';
  return null;
}

export function collecterFichiersDeProduction(dir: string, out: string[] = []): string[] {
  for (const entree of readdirSync(dir, { withFileTypes: true })) {
    const complet = resolvePath(dir, entree.name);
    if (entree.isDirectory()) {
      if (entree.name === '__tests__' || entree.name === 'node_modules') continue;
      collecterFichiersDeProduction(complet, out);
    } else if (
      entree.isFile() &&
      complet.endsWith('.ts') &&
      !complet.endsWith('.test.ts') &&
      !complet.endsWith('.d.ts')
    ) {
      out.push(complet);
    }
  }
  return out;
}

/** Tous les sites qui nomment la classe dans une déclaration, avec leur forme. */
export function balayerPortsDuLimiteur(racine: string): SitePort[] {
  const sites: SitePort[] = [];
  for (const fichier of collecterFichiersDeProduction(racine)) {
    let source: string;
    try {
      source = readFileSync(fichier, 'utf8');
    } catch {
      continue;
    }
    if (!NOM_NU.test(source) && !source.includes('getSocketRateLimiter')) continue;
    const lignes = depouiller(source).split('\n');
    lignes.forEach((ligne, index) => {
      const forme = formeDeDeclaration(ligne);
      if (!forme) return;
      sites.push({
        fichier: relative(racine, fichier),
        ligne: index + 1,
        texte: ligne.trim(),
        forme,
      });
    });
  }
  return sites;
}

/** Les ports LARGES — l'inventaire que le cliquet exige VIDE. */
export function portsLarges(racine: string): readonly SitePort[] {
  return balayerPortsDuLimiteur(racine).filter((s) => s.forme === 'port-large');
}
