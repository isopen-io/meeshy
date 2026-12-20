## 2026-12-20 — Le repli neutre d'un enum qui GOUVERNE une action n'est pas celui d'un enum qui DÉCORE, et l'ensemble des colonnes concernées se DÉRIVE (#25058)

### Contexte

#24931 a donné à `outbox.kind` la propriété « une valeur inconnue de ce build
n'emporte pas ses voisines », par une **purge**. #25049 l'a donnée à
`messages.state`, par un **repli**, et son ADR a tranché ce qui choisit entre les
deux : **la valeur de la ligne sans son enum**. Une ligne qui ne vaut rien se
jette ; une ligne qui porte le contenu de l'utilisateur se replie.

Les deux lots ont fermé **une colonne nommée à la main**. Rien ne dérivait
l'ensemble, donc rien ne disait s'il en existait une troisième. Deux sites
corrigés à la main ne font pas une propriété : ils font une liste de deux, et une
énumération porte toujours une seconde affirmation — « ce sont LES sites » — que
personne ne vérifie (leçon 261).

### Décision

### 1. L'ensemble se dérive, et le remède se déclare

`scripts/check-grdb-enum-column-fallback.mjs` (job « Gardes iOS (texte,
ubuntu) ») croise les types conformes à `FetchableRecord` — c'est lui qui fait
DÉCODER, donc c'est lui le signal, pas `PersistableRecord` — avec les enums à
`rawValue` scalaire, et exige de toute colonne **non optionnelle** un remède :

- un **repli de lecture** — l'enum porte `fromDatabaseValue(_:)` **et**
  `init(from decoder:)`. Les deux, parce qu'un record GRDB `Codable` se décode
  par l'un ou par l'autre selon la colonne et la version de GRDB : n'en fermer
  qu'un ferait tenir la propriété par la cuisine interne d'une dépendance, que
  rien ici ne garde, et le cliquet passerait au vert sans qu'elle tienne ;
- ou une **purge déclarée**, avec son site, dans le registre `DECLARED_PURGES`.
  Une exemption dont le site a disparu, ou qui ne dérive plus de `allCases`,
  rougit — une exemption ne survit pas à sa raison d'être.

Le cliquet **n'impose pas** le remède : il exige qu'il y en ait un, et que le
choix soit écrit. C'est l'ADR de #25049 rendue mécanique, pas remplacée.

Une colonne **optionnelle** n'est pas visée : elle rend `nil` sur une valeur
inconnue, ce qui est déjà un repli.

### 2. Ce que le relevé a trouvé

3 colonnes sur 11 records et 595 enums : `messages.state` (repli, #25049),
`outbox.kind` (purge, #24931) et **`outbox.status`** — la troisième, qui ne
tenait ni l'un ni l'autre.

Son exposition est réelle. `UnsentPublication.fetchAll` lit les lignes
`.createPost` **sans filtre de statut**, donc il décode le statut de chacune ;
une seule valeur inconnue faisait lever le `fetchAll`, et
`unsentPublications()` attrape, journalise et rend `[]`. L'écran « Publications
non envoyées » devenait **vide alors que les brouillons étaient là**.

Le fichier avait pourtant le bon réflexe une couche plus bas :
`RecoveredOfflinePost(record:)` décode la charge en `try?`, donc une charge
illisible ne coûte QUE sa ligne. Le statut se décodait un cran plus haut, dans le
`fetchAll`, où la tolérance par ligne n'existe pas.

### 3. Le repli d'`OutboxStatus` est `.failed` — l'opposé de celui de `MessageState`

> **`MessageState` DÉCORE une bulle ; `OutboxStatus` GOUVERNE un envoi.** Le
> repli neutre d'un enum qui décore est celui qui affirme le MOINS (`.sent` :
> une coche au lieu de deux). Le repli neutre d'un enum qui gouverne une action
> est celui qui ne prend **aucune initiative**, et laisse la décision à
> l'utilisateur.

- `.pending` rendrait la ligne éligible au drain : un statut ajouté par une
  version plus récente (une attente, une annulation en cours) se mettrait à
  **partir tout seul**, publiant au nom de l'auteur ce qu'il n'a pas demandé.
- `.inflight` dirait « en cours » pour un envoi que plus personne ne porte.
- `.exhausted` rangerait la ligne parmi les mortes, que la rétention finit par
  balayer — c'est-à-dire la purge, par un autre chemin.

`.failed` laisse la ligne en place, la montre à l'auteur, et n'avance que sur son
geste. C'est déjà le choix fait pour une ligne `.inflight` orpheline (#13824).

### Alternatives rejetées

- **Une sonde Swift générique par `Mirror(reflecting:)`**, telle que l'issue la
  proposait. `Mirror` exige une INSTANCE, pas un type, et Swift n'énumère pas
  ses types à l'exécution : la sonde aurait eu besoin d'une fabrique par record
  et d'une liste de types — donc d'exactement l'inventaire écrit à la main que le
  lot existe pour supprimer. Un relevé de SOURCE dérive le corpus sans que
  personne le nomme.
- **Imposer le repli partout, et retirer la purge de #24931.** C'est la symétrie
  apparente que l'ADR de #25049 a déjà refusée ; `outbox.kind` et `outbox.status`
  sont deux colonnes de la MÊME table et n'appellent pas le même remède. Un
  témoin fige ce contraste
  (`test_anUnknownKindStillThrows_becauseItsRemedyIsThePurge`) pour qu'un lot
  futur ne l'uniformise pas.
- **Réécrire la ligne au passage** (`UPDATE outbox SET status = 'failed'`). Un
  repli de LECTURE n'est pas une migration : la valeur brute reste sur le disque,
  donc réinstaller le build qui la connaît la retrouve intacte. Et comme le drain
  (`status = 'pending'`) comme la rétention des lignes terminales
  (`status IN ('failed','exhausted')`) élisent par un filtre SQL sur la colonne
  BRUTE, la valeur inconnue ne répond à aucun des deux : la ligne devient
  **lisible**, ni envoyable ni balayable.

### Conséquences

- Ajouter à un record GRDB une colonne d'enum non optionnelle sans repli ni purge
  déclarée fait rougir une garde, **et la garde nomme la colonne**.
- Retirer un cas d'`OutboxStatus` est une migration, jamais un `sed` : les
  appareils qui ont gravé le cas partant le reliront en `.failed`, donc une ligne
  qui attendait se montrera en échec.
- Le cliquet ROUGIT si son corpus est vide (records, enums ou colonnes) : un
  relevé vide rend zéro contrevenant, et zéro contrevenant a la forme d'une
  autorisation.

### Preuve

`node scripts/check-grdb-enum-column-fallback.mjs --self-test` (12 propriétés de
dérivation, dont « un seul des deux chemins de décodage fermé ⇒ rouge » et la
non-vacuité du corpus réel) puis le verdict sur le dépôt ; `check_house_rules.sh`,
`check_cohesion_budget.sh`, `check_test_registration.sh` ;
`OutboxUnknownStatusFallbackTests` (7 témoins).
