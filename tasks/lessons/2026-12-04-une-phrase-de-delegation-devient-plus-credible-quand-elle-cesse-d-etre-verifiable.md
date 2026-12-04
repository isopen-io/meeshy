## Une phrase de délégation devient PLUS crédible au moment précis où elle cesse d'être vérifiable

**Date** : 2026-12-04 · **Lots** : #20717 puis #20720 · **Trouvé par un audit adversarial, contre moi**

### La forme du piège

`viewerAudience.ts` écrivait depuis #7184 : « le blocage des accès unitaires
appartient à `canUserConsumePost` ». Au moment où elle a été écrite, cette phrase
était fausse des DEUX côtés — le filtre ne posait pas la règle, et le domicile
désigné ne l'avait jamais reçue. C'est la leçon du 2026-11-27 : *une délégation
écrite se vérifie chez le délégataire.*

J'ai appliqué cette leçon, fermé le délégataire (#20717), et **compté parmi mes
portes fermées des accès qui n'appellent pas le délégataire**. Trois documents
poussés l'affirmaient. L'audit adversarial l'a mesuré en une ligne : `PostService`
n'importe de `postVisibility` que `isEphemeralPostType` et `RepostPassage`.

Le piège n'est pas que j'aie lu la phrase trop vite. C'est que **fermer le
délégataire a rendu la phrase plus crédible**. Avant #20717, vérifier le
délégataire suffisait à voir qu'il ne faisait rien. Après, le délégataire fait
exactement ce que la phrase annonce — et il reste à vérifier une chose que la
lecture du délégataire ne peut plus révéler : **que l'appelant l'appelle**.

> Une phrase de délégation dit une INTENTION, jamais un état. Et son état se
> vérifie en DEUX endroits, pas un : le délégataire fait-il le travail, et
> l'appelant le lui confie-t-il ? Réparer le premier supprime le seul symptôme
> qui rendait le second visible.

### La règle que je m'applique

**Devant une phrase qui délègue une règle, vérifier l'ARÊTE, pas les deux
sommets.** La question n'est ni « le délégataire applique-t-il la règle ? » ni
« la phrase est-elle juste ? », mais : **`grep` de l'appel, depuis l'appelant.**
Un `import` qui ne contient pas le nom du verdict clôt la question en une
commande, et c'est la mesure que l'audit a faite.

Corollaire : le lot qui ferme un délégataire **doit écrire chez lui ce qu'il ne
gouverne PAS**, nominativement, avec son suivi. Sans quoi le lot suivant relira la
même phrase, trouvera le délégataire conforme, et conclura comme moi. C'est
désormais dans le doc-comment de `canUserConsumePost`.

### Ce que le lot de réparation a trouvé en plus, et qui n'était dans aucune issue

Les deux raisons ÉCRITES du refus de #7184 ne tenaient plus, et l'une pour une
raison factuelle :

- « cela mettrait une règle d'audience de LISTE sur le chemin d'un post nommé » —
  la séparation n'est pas une règle d'audience, c'est un refus d'accès, qui vaut
  quelle que soit la visibilité ;
- « cela ferait payer deux lectures à chaque suppression » — **`deletePost`
  n'appelle pas ce filtre**. Le coût invoqué portait sur un appel qui n'existe pas.

> Une raison de refus VIEILLIT, et une raison de COÛT vieillit plus vite qu'une
> raison de principe : elle parle d'un appel, et les appels changent. Avant de se
> fier à un refus documenté, mesurer que son coût existe encore — la décision peut
> être juste pour une raison qui ne l'est plus, ou fausse pour une raison qui ne
> l'a jamais été.

### Et la réparation elle-même a reproduit la forme du piège, une couche plus bas

Fermer le filtre n'aurait fermé PERSONNE : deux des accès relisent sans filtre et
laissent la seule référence décider. Or le lecteur séparé qui tient l'identifiant
le tient précisément d'une notification de référence. La question qui l'attrape
est celle du cycle 123, portée d'un résolveur à une garde : **« ce que je viens de
fermer est-il le seul chemin ? »** — et elle se répond en lisant la fonction
jusqu'au bout, pas en lisant la ligne qu'on vient d'écrire.
