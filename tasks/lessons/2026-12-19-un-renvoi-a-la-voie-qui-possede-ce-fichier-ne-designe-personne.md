## Un renvoi à « la voie qui possède ce fichier » ne désigne personne

**Date** : 2026-12-19 · **Lot** : #24895 (cycle 312) · **Mesuré** : 26 genres
d'outbox, 16 enfilés, 7 servis ailleurs, **3 morts**.

### Ce qui s'est passé

#24817 avait trouvé UN genre d'outbox déclaré que personne n'enfilait
(`.toggleLikeComment`). #24895 demandait le balayage de la classe entière. Il
rend **trois** genres sans aucun enfileur de production : `.deleteComment`
(#24930), `.createConversation` (#24931), `.repostStory` (#24932).

Le deuxième est le plus instructif, et il ne ressemble pas à un oubli.
`NewConversationViewModel` porte, depuis longtemps, un commentaire qui pose le
**diagnostic exact** et le **plan exact** :

> Deliberately NOT routed through the `.createConversation` outbox kind […]
> despite that kind existing and **never being enqueued anywhere**
> ("OutboxKinds morts") […] Reconciling/removing the dead kind belongs to
> **whichever lane owns** `OutboxDispatcher.swift` / `OutboxRecord.swift`.

Tout y est : le fait, sa raison (l'écran a besoin de l'objet créé
SYNCHRONEMENT pour y naviguer), la conclusion (le genre est à retirer), et même
le pluriel — « OutboxKind**s** morts » — qui dit que l'auteur en avait vu
plusieurs. Le genre est toujours là, avec son dispatcher et ses deux phrases de
pastille.

### La leçon

> **Un renvoi à « la voie qui possède ce fichier » n'a pas d'adresse.** Il se
> lit comme une délégation — quelqu'un d'autre s'en occupera — alors qu'aucun
> « quelqu'un » n'existe : aucune session ne se réveille en se demandant quels
> fichiers elle possède. Un constat juste, assorti d'un plan juste, peut donc
> survivre indéfiniment à côté du code qu'il condamne, parce qu'il n'a ni
> destinataire ni site où rougir.

Ce dépôt a déjà la règle qui l'empêche (« ce qu'on découvre en chemin devient
une **issue** à son tour — jamais une ligne dans un fichier »). Ce cas en donne
la forme sous laquelle on la viole sans s'en apercevoir : **on ne croit pas
écrire une dette, on croit la ranger.** Le signe qui l'annonce est une phrase
qui nomme un PROPRIÉTAIRE plutôt qu'un numéro — « belongs to whichever lane »,
« à traiter par le lot qui touchera X », « le propriétaire de ce module
tranchera ». À cet instant, la question n'est pas « qui possède ce fichier ? »
mais **« quel numéro porte ce que je viens de constater ? »**.

### La moitié qui regarde le remède, et qui a failli le gâcher

L'inventaire que #24895 demandait tenait en une phrase : « les genres sans
enfileur sont DÉCLARÉS, un par ligne, avec leur raison ». Écrit ainsi, il aurait
été **une liste d'exemptions** — sept entrées disant « celui-là entre par un
chemin dédié », qu'aucune mesure ne confronte à rien. Une telle liste ne rougit
jamais : elle absorbe le genre suivant.

Ce qui la sauve est une distinction que l'issue avait eu raison d'écrire :
**« pas d'enfileur » et « enfilé ailleurs » ne sont pas la même phrase**, donc
deux inventaires et non un. Et, pour le premier, une exigence de plus — chaque
entrée **nomme le symbole** de son chemin de remplacement
(`enqueueReaction(`, `SettingsActionQueue.shared.enqueue`,
`StoryPublishQueue.shared`), dont le balayage exige un appelant de production.

> **Un inventaire qui AFFIRME un chemin de remplacement est une autorisation ;
> un inventaire qui EXIGE l'appelant de ce chemin est une mesure.** Les deux se
> ressemblent ligne pour ligne — même nom de genre, même raison écrite — et
> seul le second tombe le jour où le chemin disparaît ou change de nom.

### Et le corpus d'un tel balayage exclut son CALLEE, ce qui se prouve

La file écrit `OutboxRecord(kind: .editMessage)` dans ses propres
`enqueueEdit`/`enqueueDelete`/`enqueueReaction`, sans que personne n'ait rien
demandé. Un balayage qui compte ces écritures déclare enfilé **tout genre que la
file sait écrire**, c'est-à-dire tous : il rend alors le verdict « aucun
orphelin » pour la raison qui le rend aveugle.

L'exclusion est donc nécessaire — et, comme toute exclusion, elle doit prouver
qu'elle **retient** quelque chose, sans quoi elle pourrait exclure l'arbre
entier sans rien changer aux verdicts, qui deviendraient tous vrais par
vacuité. Deux témoins, pas un : `queueImplementations(writing: "editMessage")`
n'est pas vide (l'exclusion attrape), et `productionEnqueuers(of: "editMessage")`
l'est (elle n'est pas contournée). C'est la même forme que la non-vacuité d'un
relevé (#24791 : *un relevé partiel ne rend pas moins de résultats, il rend zéro
contention*), appliquée cette fois au **retrait volontaire** d'une partie du
corpus plutôt qu'à son incomplétude accidentelle.

### Ce que ça donne

`OutboxEnqueuerSweep` (site unique du balayage, partagé avec le témoin de
#24817) et `OutboxKindEnqueuerInventoryGuardTests` : totalité sur
`OutboxKind.allCases`, deux inventaires disjoints, chemins dédiés vérifiés par
leur appelant, orphelins vérifiés orphelins et porteurs d'une issue,
non-vacuité du corpus (5 688 fichiers), du signal indirect (`.blockUser`, qui
n'est enfilé qu'en relayant un paramètre `kind:`) et de l'exclusion. Mutation
jouée : retirer l'enfileur de `.toggleLikeComment` rend le cliquet ROUGE.

### Et le lot l'a commise en l'écrivant

Le journal de ce cycle a d'abord rangé une quatrième dette en prose — « une
question hors périmètre : deux files durables tiennent la même promesse » —
dans le paragraphe qui suivait immédiatement la leçon ci-dessus. Elle porte
maintenant un numéro (#24933). *Écrire une règle ne l'applique pas au lot qui
l'écrit* : la relecture qui l'attrape consiste à chercher, dans son propre
rendu, toute phrase qui CONSTATE sans citer de numéro.
