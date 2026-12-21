## Un remède invoqué comme un fait, et qui ne s'exécute pas (2026-12-13, #23683)

Trois commentaires de ce dépôt justifiaient une clause négative en invoquant une
reprise de données :

> « … comme `isViewOnce: false` : **la migration 022 pose `false`** sur les
> messages et les pièces écrits avant le champ. »
> — `routes/conversations/messages-media-kinds.ts`

> « Le schéma la fait naître vide (`@default([])`) et **la migration 022 la
> pose** sur les posts qui ne la portent pas. »
> — `services/posts/__tests__/postVisibility.filter.test.ts`

> « **Un document antérieur (sans priorité) se range parmi les ordinaires.** »
> — `services/reports/priorityQueue.ts`

Les trois sont au présent de l'indicatif. Les trois décrivent un état. Les trois
sont faux, et le troisième n'avait même pas de migration derrière lui.

### Ce que la mesure a rendu

La migration 022 existe. Sa première instruction est :

```js
const db = db.getSiblingDB("meeshy");
```

Le `const db` **ombre le global sur toute la portée du script**, donc son propre
initialiseur ne peut pas le lire : zone morte temporelle, `ReferenceError` avant
la moindre écriture. **Six scripts du répertoire portaient ce motif** (008, 012,
014, 020, 021, 022). Et la liste `MIGRATIONS` du lanceur **s'arrêtait à 012** :
dix scripts n'étaient joignables qu'à la main — dont les trois reprises que ces
commentaires invoquaient. Le lanceur a `set -e` et invoque `mongosh --file`, qui
sort en 1 : le script 008, qui portait le défaut ET figurait dans la liste,
interrompait la série entière.

Conséquences SERVIES aujourd'hui, chacune avec son témoin :

| ce qu'une négation écarte | ce que l'utilisateur voit |
|---|---|
| `Message.isViewOnce` absent | le média n'est **pas dans la galerie** (`view=media`) |
| `Post.visibilityUserIds` absent | la publication « tous mes amis SAUF personne » **disparaît du fil** (#23678) |
| `Report.priority` absent | le signalement est dans **aucun palier** de la file de modération, et le `total` le compte quand même |

### Les trois règles qui en sortent

**1. `node --check` ne voit pas ce défaut.** La syntaxe est valide ; c'est
l'exécution qui jette. Un script de migration se garde en le FAISANT DÉMARRER
contre une base simulée — c'est le seul instrument qui distingue « ça compile »
de « ça part ». Garde :
`services/gateway/src/__tests__/security/mongodb-migrations-runnable.test.ts`.

**2. Réparer et inscrire sont deux moitiés, et aucune ne subsume l'autre.** Un
script réparé mais absent de la liste du lanceur reste injoignable ; un script
inscrit mais cassé casse la série. La garde tient les deux, plus l'ORDRE des
numéros — une reprise se passe dans l'ordre.

**3. Le dépôt a DEUX répertoires de migrations, et un lot qui en écrit une doit
regarder les deux.** `packages/shared/prisma/migrations/` et
`scripts/migrations/mongodb/`. En livrant #23627, j'ai écrit une migration de
reprise pour `Post.visibilityUserIds` et `CallRecording.consentedUserIds` **sans
avoir vu 022, qui couvrait déjà les deux** : un doublon, sous une autre forme,
dans un autre répertoire, avec son propre témoin. C'est exactement la forme que
la leçon du cycle précédent avait nommée —

> **un doublon qui prend une autre FORME que l'original ne se détecte pas par
> « mon diff est-il vide ? » ; il se détecte en relisant le fichier d'ARRIVÉE**

— et le fichier d'arrivée, ici, était un répertoire que je n'avais pas ouvert. La
question à poser avant d'écrire une migration n'est pas « où vont les
migrations ? » mais **« où vont les migrations de CETTE espèce, et y en a-t-il
déjà une qui touche ce champ ? »**, et elle se répond par un `grep` du nom du
champ dans tout le dépôt, jamais par le chemin qu'on connaît.

### Et la forme de la phrase est le signal

Les trois commentaires ont la même grammaire : un présent qui décrit un ÉTAT du
monde, posé pour justifier du code. Le dépôt nomme déjà cette espèce — *« un
commentaire qui ÉNONCE une contrainte est une affirmation, et se vérifie comme
telle »*, *« un document qui dit vrai sur le principe et faux sur l'état est plus
coûteux qu'un document absent »*. Ce qui est neuf, c'est la cible : ici
l'affirmation ne porte ni sur le code ni sur le parc des clients, mais sur **une
opération qu'un humain devait lancer**. Personne ne tient ce genre de phrase à
jour, parce que rien ne la relit au moment où elle devient fausse — et elle
devient fausse par DÉFAUT, puisqu'une migration non lancée est l'état initial.

Devant « la migration X pose Y », demander : *a-t-elle tourné, où, et qu'est-ce
qui le prouve ?* Si la réponse n'est pas dans le dépôt, la phrase doit dire que
la reprise RESTE À FAIRE, et nommer l'issue qui la porte.
