# 2026-12-04 — La suite qui prouvait l'exclusion multi-nœuds ne tournait pas en CI (#21126)

**Date** : 2026-12-04 · **Branche** : `claude/exciting-planck-87dm1d` · **Issue** : #21126

Suivi de la chaîne #20990 → #21033 → #21078 → #21081 → #21083 → #21086. #21126
est le constat C6 de l'audit adversarial de #21081 ; il demandait d'abord une
MESURE — « lire un log de CI récent pour savoir si l'image du runner embarque
`redis-server` ; l'audit n'a pas pu le vérifier ».

## La mesure, faite

| question | réponse, et sa source |
|---|---|
| `redis-server` dans les workflows ? | **non** — `grep -rn redis .github/workflows/*.yml` rend UNE ligne, et c'est un commentaire sans rapport |
| le runner l'embarque-t-il ? | **non** |
| comment on le sait | run **47342959710** (`dev` à `76ba07bb3`, 2026-12-04, conclusion `success`) : tranche 2/3 (job 145092556456) « Test Suites: **1 skipped**, 1093 passed, 1093 of 1094 total » ; tranche 3/3 (job 145092556490) « **1 skipped**, 1094 passed, 1094 of 1095 total » ; tranche 1/3 « 1095 passed, 1095 total » |
| les deux sautées sont-elles bien les nôtres ? | **oui** — `grep -rln redisServerAvailable` rend exactement DEUX fichiers du dépôt, et ce sont les deux suites de l'issue ; aucun autre `describe.skip` n'existe sous `services/gateway/src` |
| le conteneur de session, lui ? | `redis-server` **présent** (7.0.15) — d'où des suites qui passent ici et se taisent là, la pire combinaison pour s'en apercevoir |

Les deux suites sont donc **hors de la voie de parité** (vérifié :
`node scripts/ci/voie-parite.mjs --liste gateway` ne les contient pas) et hors
du gate. L'une d'elles prouve une propriété de SÉCURITÉ : qu'un lecteur que la
loi des cercles refuse ne reçoit pas la frappe depuis un AUTRE nœud (#21081,
#16800). **Elle n'était gardée en CI par aucun témoin, et aucun rouge ne pouvait
le dire.**

## Ce que le lot a refusé de faire, et pourquoi

Le critère de fin de l'issue s'arrêtait à « s'il ne l'est pas, il l'est après ce
lot ». Ajouter la ligne `apt` répare **l'instant** : un retrait ultérieur de cette
ligne ne rend pas une erreur, il rend le silence — exactement l'état qu'on vient
de mesurer. L'issue l'avait d'ailleurs anticipé dans sa dernière phrase (« une
suite sautée est verte, donc l'absence de rouge ne dit rien »), sans en tirer la
conséquence sur la FORME du correctif.

D'où un lot à **deux moitiés dont aucune ne subsume l'autre** :

1. la CI installe `redis-server` et le VÉRIFIE (`command -v`), à côté des quatre
   binaires que le job exigeait déjà ;
2. **le discriminant d'un saut cesse d'être la disponibilité du binaire pour
   devenir l'ENVIRONNEMENT** — hors CI on saute en le disant, sous CI on rougit
   en nommant l'étape qui l'installe.

C'est l'alignement sur les voisins : `ffmpeg`, `jpegtran`, `avifenc` et
`heif-convert` ÉCHOUENT quand ils manquent (`ExifStrip.gain-map.test.ts`). Le
redis gardait en plus le saut hors CI, que ses voisins n'ont pas — et c'est ce
qu'il faut garder, puisque les 17 rouges de conteneur que le `CLAUDE.md` racine
documente viennent précisément de voisins qui ne savent pas se taire.

**Aucune échappatoire par variable d'environnement.** Une variable qui rend le
saut acceptable sous CI est ce que quelqu'un posera le jour où le rouge dérange,
et la propriété redeviendrait non gardée en silence. Un témoin l'interdit
nommément sur cinq orthographes plausibles.

## Le défaut de forme que la garde a trouvé chez elle

Le cliquet qui interdit le retour du motif privé CITE l'idiome interdit dans son
doc-comment, pour dire ce qu'il interdit : **il s'est dénoncé lui-même au premier
tour.** S'exclure du balayage aurait ouvert le seul trou qu'il existe pour fermer
(une sonde RÉELLE posée là ne serait plus vue). Il ne lit donc que les lignes qui
S'EXÉCUTENT, et sa propre fixture se COMPOSE
(`['spawnSync(', "'redis-server'"].join('')`) au lieu de s'écrire — un littéral
entier y serait une vraie entrée d'inventaire. Deux témoins gardent le
dépouillement dans les deux sens : il doit VOIR une sonde de code et IGNORER une
sonde citée.

> C'est la règle du `CLAUDE.md` racine (« dépouiller les commentaires, sans quoi
> on retrouve les commentaires des cycles précédents au lieu des défauts »)
> rencontrée par l'autre bout : ici la prose ne rendait pas le balayage AVEUGLE,
> elle le rendait **menteur dans le sens de l'alarme**. Le remède est le même.

Et le garde de workflow dépouille les commentaires pour la raison SYMÉTRIQUE : ce
lot a écrit, dans `ci.yml`, une prose qui cite `redis-server` cinq fois. Sans
dépouillement, retirer la ligne `apt` laissait le garde VERT — mesuré, la
mutation passait.

## Preuve

| garde | verdict |
|---|---|
| les deux témoins du verdict à trois états | **ROUGES** par mutation (retour au comportement d'avant : 2 tombent, les 3 qui passeraient de toute façon restent verts) |
| le garde de `ci.yml` | **ROUGE** par mutation, deux fois : `redis-server` retiré de la liste `apt` (la prose le citant toujours), puis `command -v redis-server` retiré |
| le cliquet du site unique | **ROUGE** par mutation (une sonde privée réintroduite dans une suite : l'inventaire la nomme) |
| le chemin fail-closed, de bout en bout | `CI=true` + `redis-server` injoignable ⇒ **1 suite rouge**, message nommant l'étape du workflow |
| le chemin du saut, de bout en bout | hors CI + injoignable ⇒ « 1 skipped », en le disant |
| les deux suites à Redis réel, binaire présent | **4 témoins verts** (elles TOURNENT) |
| `src/socketio` entier | 242 suites / 3 490 témoins verts |
| cliquets `jest-suite-count`, `jest-ci-hidden-suites`, budgets de taille (gateway, gateway-test, shared), `claude-md-paths-exist`, `journal-one-file-per-entry`, `lessons-numbering-single-key` | verts |
| `packages/shared/__tests__/ci/` (la famille entière) | 27 fichiers / 233 témoins verts |
| `tsc --noEmit` passerelle | 0 erreur |
| `tsc-never-loaded-tests-ratchet` (gate A de #6160) | vert — le seul gate qui typeche les fichiers de test, et ce lot en ajoute trois |
| `voie-parite --self-test` | vert, inventaire inchangé (17 web, 32 passerelle) |

**La preuve qui manque jusqu'à la CI** : que les deux suites ne se sautent PLUS
sur un runner. Elle ne peut venir que d'un run, et elle se lit à « 0 skipped »
sur les trois tranches — à confronter au « 1 skipped » de deux tranches mesuré
ci-dessus. Elle est consignée dans le commentaire de clôture de l'issue, pas ici.

## Ce qui reste

- **#21125** (les deux fenêtres de `fetchSockets` que le fail-closed ne couvre
  pas) et **#21127** (trois registres de salon encore par processus) restent
  ouvertes et ne sont pas touchées par ce lot.
- **#21084** (la fenêtre de course additive sur la ligne du frappeur) reste à
  REMESURER depuis la fusion de #21081, comme le journal du 2026-11-30 le
  demandait.
- Les deux suites restent hors de la **voie de parité**. Les y porter ferait
  dépendre le premier job de la CI du binaire ; c'est une décision à instruire,
  pas un oubli de ce lot.
