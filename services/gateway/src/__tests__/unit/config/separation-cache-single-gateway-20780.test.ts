/**
 * **LA FRAÎCHEUR DU CACHE DE SÉPARATION EST UNE AFFIRMATION SUR LA TOPOLOGIE**
 * (#20780).
 *
 * `socketio/separatedRooms.ts` tient son cache dans un `Map` de MODULE, et
 * `invalidateSeparationAround` n'est appelée que par les deux écrivains de
 * `blockedUserIds` — donc **uniquement dans le processus qui écrit le blocage**.
 * Sur UNE réplique, la fraîcheur tient donc à l'invalidation, comme son
 * doc-comment le dit. Au-delà, la réplique qui n'a pas servi l'écriture garde
 * son entrée jusqu'au TTL, et la garantie réelle redevient ces 5 secondes.
 *
 * Ce que la fenêtre laisse passer est du CONTENU — le texte et les médias d'un
 * commentaire, ou la source republiée — livré à qui vient de bloquer (#20216,
 * et #20711 qui a doublé la surface en y ajoutant la séparation des COMPAGNONS).
 *
 * ─── POURQUOI UN CLIQUET, ET PAS SEULEMENT UNE PROSE JUSTE ───────────────
 *
 * L'issue le dit d'elle-même : « une affirmation de fraîcheur se périme quand
 * la topologie change — **sans qu'une ligne de code bouge** ». Une prose, même
 * exacte, se périme par le MÊME mécanisme : personne ne relit le doc-comment
 * d'un cache en ajoutant une réplique. Ce témoin fait rougir le changement de
 * topologie chez celui qui l'écrit, ce qui exécute mécaniquement la dernière
 * ligne du critère de fin de #20780 — « le lot qui ajoute une seconde
 * passerelle CITE cette issue » — au lieu de l'espérer.
 *
 * **Il ne garde pas le MÉCANISME, il garde la TOPOLOGIE.** Le jour où une
 * invalidation par Redis pub/sub est écrite (forme 1 de l'issue, dont l'idiome
 * existe déjà : `AgentAdminRelay`), ce témoin reste utile et c'est son
 * inventaire qui s'ouvre, avec la raison qui l'autorise.
 *
 * ─── LA PORTÉE EST UNE AFFIRMATION, DONC ELLE SE MESURE ──────────────────
 *
 * Mesuré le 2026-11-28 : le dépôt porte **treize** fichiers de compose, dont
 * **quatre sont des LIENS** de la racine vers `infrastructure/docker/compose/`
 * et un est un INSTANTANÉ daté sous `docs/`. Les lire tous les treize
 * compterait quatre fois les mêmes services ; ne lire que la racine en
 * manquerait cinq. Le balayage lit donc les fichiers RÉELS, et nomme ce qu'il
 * laisse dehors.
 *
 * Et le discriminant de SERVICE est borné à la section `services:` : `prod` et
 * `staging` déclarent `gateway_uploads` / `gateway_sounds` sous `volumes:`, que
 * « le nom contient gateway » prendrait pour des services. Un inventaire qui
 * compte des volumes pour des répliques est une affirmation fausse sur le
 * monde, pas une garde.
 *
 * @jest-environment node
 */
import fs from 'fs';
import path from 'path';

const REPO = path.resolve(__dirname, '..', '..', '..', '..', '..', '..');

/**
 * Les fichiers de compose RÉELS — liens exclus (ils dupliqueraient leur cible)
 * et instantané daté exclu (`docs/infrastructure/snapshots/`, une PHOTO de la
 * production du 2026-01-25 : il raconte ce qui était vrai à sa date et ne se
 * déploie pas).
 */
const SNAPSHOT_DIR = path.join('docs', 'infrastructure', 'snapshots');

const composeFiles = (dir: string, out: string[] = []): string[] => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) composeFiles(full, out);
    else if (/^docker-compose.*\.ya?ml$/.test(entry.name)) out.push(path.relative(REPO, full));
  }
  return out;
};

const deployable = (): readonly string[] =>
  composeFiles(REPO).filter((file) => !file.startsWith(SNAPSHOT_DIR)).sort();

/** Le corps de la section `services:` — une section de premier niveau s'arrête à la suivante. */
const servicesSection = (source: string): string => {
  const start = source.search(/^services:\s*$/m);
  if (start < 0) return '';
  const rest = source.slice(start).replace(/^services:\s*$/m, '');
  const end = rest.search(/^[A-Za-z_-]+:\s*$/m);
  return end < 0 ? rest : rest.slice(0, end);
};

/** Les services dont le nom nomme la passerelle, avec leur BLOC. */
const gatewayServices = (file: string): readonly { readonly service: string; readonly block: string }[] => {
  const section = servicesSection(fs.readFileSync(path.join(REPO, file), 'utf8'));
  const names = [...section.matchAll(/^ {2}([a-z0-9_-]*gateway[a-z0-9_-]*):\s*$/gm)];
  return names.map((match, index) => {
    const from = match.index ?? 0;
    const next = names[index + 1]?.index ?? section.length;
    return { service: match[1], block: section.slice(from, next) };
  });
};

/**
 * Le nombre de répliques qu'un bloc DÉCLARE — `deploy.replicas`, `scale`, ou
 * rien (1 par défaut). Lu sans parseur YAML, comme ses voisins de ce répertoire.
 */
const declaredReplicas = (block: string): number => {
  const match = block.match(/^\s+(?:replicas|scale):\s*(\d+)\s*$/m);
  return match ? Number(match[1]) : 1;
};

/**
 * **L'INVENTAIRE DES RÉPLIQUES AUTORISÉES — VIDE, et à défendre.** Une entrée
 * ici déclare « cette passerelle tourne à plusieurs exemplaires ET le cache de
 * séparation franchit les processus », ce qui exige la forme 1 ou 2 de #20780.
 * Il n'y a pas de réplique supplémentaire légitime à porter tant que
 * l'invalidation est process-locale.
 */
const REPLIQUES_AUTORISEES: ReadonlyMap<string, string> = new Map();

describe('le cache de séparation suppose UNE passerelle (#20780)', () => {
  const files = deployable();

  // Sans ce témoin, un répertoire déplacé ou un motif changé viderait le
  // balayage et déclarerait la topologie conforme — vert pour la raison
  // exactement inverse de celle qu'on croit.
  it('balaie les fichiers de compose déployables — un balayage vide ne rougit jamais tout seul', () => {
    expect(files.length).toBeGreaterThanOrEqual(8);
    expect(files).toContain(path.join('infrastructure', 'docker', 'compose', 'docker-compose.prod.yml'));
    expect(files.every((file) => !file.startsWith(SNAPSHOT_DIR))).toBe(true);
  });

  // Le témoin de CADRAGE : un discriminant de service devenu muet rendrait le
  // verdict « aucune réplique » sans avoir regardé une seule passerelle.
  it('trouve les services de passerelle, et EUX SEULS — pas les volumes homonymes', () => {
    const found = files.flatMap((file) => gatewayServices(file).map(({ service }) => `${path.basename(file)}:${service}`));

    expect(found.sort()).toEqual([
      'docker-compose.dev.yml:gateway',
      'docker-compose.local.yml:gateway',
      'docker-compose.prod.yml:gateway',
      'docker-compose.staging.yml:gateway-staging',
    ]);
  });

  it('aucune passerelle ne déclare plus d’UNE réplique', () => {
    const multiples = files.flatMap((file) =>
      gatewayServices(file)
        .map(({ service, block }) => ({ service, replicas: declaredReplicas(block), file }))
        .filter(({ replicas }) => replicas > 1)
        .filter(({ file: f, service }) => !REPLIQUES_AUTORISEES.has(`${path.basename(f)}:${service}`))
        .map(
          ({ file: f, service, replicas }) =>
            `${path.basename(f)}:${service} déclare ${replicas} répliques — le cache de séparation `
            + `(socketio/separatedRooms.ts) devient PÉRIMÉ jusqu'au TTL sur la réplique qui n'a pas `
            + `servi l'écriture du blocage, soit du CONTENU de commentaire livré à qui vient de `
            + `bloquer (#20216, #20711). Écrire l'invalidation inter-processus (#20780 forme 1, `
            + `idiome AgentAdminRelay) ou le cache dans Redis (forme 2), PUIS inscrire cette `
            + `réplique dans REPLIQUES_AUTORISEES avec sa raison.`,
        ),
    );

    expect(multiples.sort()).toEqual([]);
  });

  /**
   * `docker compose up --scale gateway=N` contourne le fichier entièrement : la
   * topologie se décide alors dans un script, que le témoin ci-dessus ne lit
   * pas. Les deux portes sont disjointes et aucune ne subsume l'autre.
   */
  it('aucun script ne met la passerelle à l’échelle par la ligne de commande', () => {
    const scripts = (dir: string, out: string[] = []): string[] => {
      if (!fs.existsSync(dir)) return out;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules') continue;
        const full = path.join(dir, entry.name);
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) scripts(full, out);
        else if (/\.(sh|mjs|cjs|js|ts)$/.test(entry.name)) out.push(full);
      }
      return out;
    };

    const roots = [path.join(REPO, 'scripts'), path.join(REPO, 'infrastructure')];
    const files_ = roots.flatMap((root) => scripts(root));
    expect(files_.length).toBeGreaterThan(0);

    const scaled = files_
      .filter((file) => /--scale[ =][a-z0-9_-]*gateway/.test(fs.readFileSync(file, 'utf8')))
      .map(
        (file) =>
          `${path.relative(REPO, file)} met la passerelle à l'échelle hors du compose — `
          + `même conséquence et même remède que ci-dessus (#20780).`,
      );

    expect(scaled.sort()).toEqual([]);
  });
});
