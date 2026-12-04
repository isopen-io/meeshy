## Le discriminant d'un SAUT de suite est l'ENVIRONNEMENT, jamais la disponibilité du binaire (#21126)

Deux suites de la passerelle montent deux instances Socket.IO **indépendantes**
sur un `redis-server` réel. Aucun double ne peut les remplacer : un double d'`io`
rend l'exclusion qu'on lui demande, et la question est de savoir si l'adaptateur
la fait respecter chez le **voisin**. L'une d'elles prouve une propriété de
SÉCURITÉ — la frappe n'atteint pas, depuis un autre nœud, un lecteur que la loi
des cercles refuse (#21081, #16800).

Les deux portaient le même idiome, à trois lignes près :

```ts
const redisServerAvailable = spawnSync('redis-server', ['--version']).status === 0;
const describeIfRedis = redisServerAvailable ? describe : describe.skip;
```

C'est de la bonne conduite apparente : la suite ne casse pas un poste qui n'a pas
le binaire, et elle le DIT. Mais la CI n'installait pas `redis-server` — mesuré
sur le run 47342959710 (`dev` à `76ba07bb3`), les tranches 2/3 et 3/3 du job
passerelle rendaient chacune « Test Suites: **1 skipped** », soit exactement ces
deux fichiers, les seuls du dépôt à porter ce motif.

> **Une suite sautée est VERTE.** L'absence de rouge n'est donc pas une mesure :
> c'est ce qui a permis à la propriété de sécurité de rester non gardée en CI
> sans que rien ne le dise, pendant que les quatre autres dépendances binaires du
> même job (`ffmpeg`, `jpegtran`, `avifenc`, `heif-convert`) ÉCHOUENT quand elles
> manquent — pénibles, et honnêtes.

La réparation n'est pas « ne jamais sauter » : sauter est juste là où personne n'a
promis le binaire. Elle est de changer le DISCRIMINANT.

| binaire sur le PATH | la CI tourne | verdict |
|---|---|---|
| oui | — | la suite TOURNE |
| non | non | sautée, en le DISANT |
| non | **oui** | **ROUGE**, en nommant l'étape qui l'installe |

Trois choses apprises en l'écrivant, et chacune a coûté un tour :

- **Installer le binaire ne suffit pas.** Une ligne `apt` se retire, et son
  retrait rend le silence, pas une erreur. Il faut les DEUX : la CI l'installe, et
  la suite rougit quand il manque — sans quoi on a réparé l'instant, pas la
  propriété.
- **Pas d'échappatoire par variable d'environnement.** Une variable qui rend le
  saut acceptable sous CI est exactement ce que quelqu'un posera le jour où le
  rouge dérange, et la garde redeviendrait silencieuse sans qu'un témoin tombe.
- **Un balayage qui interdit un idiome doit DÉPOUILLER les commentaires.** La
  garde cite l'idiome interdit pour dire ce qu'elle interdit : elle s'est
  dénoncée elle-même au premier tour. S'exclure du balayage aurait ouvert le seul
  trou qu'elle existe pour fermer ; elle ne lit donc que ce qui S'EXÉCUTE, et sa
  propre fixture se COMPOSE (`['spawnSync(', "'redis-server'"].join('')`) plutôt
  que de s'écrire.

Et la question générale, qui ne porte pas que sur un binaire : **pour toute
condition qui rend une suite inopérante — binaire, service, variable, réseau —
demander « où cette condition est-elle PROMISE ? », puis faire rougir là, et
seulement là.** Une suite qui décide seule de se taire décide seule de ce qu'elle
garde.

Sites : `services/gateway/src/__tests__/helpers/redis-server-suite.ts` (le
verdict, site unique), `services/gateway/src/__tests__/redis-server-skip-single-site-guard.test.ts`
(le motif privé ne revient pas),
`packages/shared/__tests__/ci/redis-server-installed-where-the-gateway-suite-runs.test.ts`
(la ligne `apt` ne disparaît pas en silence).
