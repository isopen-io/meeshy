## « Fixer à la source » suppose qu'on sache de quelle source il s'agit

**Date** : 2026-11-28 · **Lot** : #20855 · **Trouvé** : en suivant la
prescription d'une issue que j'avais moi-même écrite la veille

### Le cas

Un invité dont le lien de partage vient d'échoir restait dans l'audience d'une
édition de message. L'issue — rédigée depuis un constat d'audit — prescrivait :

> « **Faire interroger la porte des liens par la branche `room`** — la
> réparation à la source, et elle vaut pour tous les consommateurs de cette loi.
> […] La forme 1 est la bonne : le même écart vaut de `message:translation` et
> d'`emitAttachmentUpdated`, qui lisent la même loi. »

**Mesuré faux.** Les trois consommateurs de `kind: 'room'` émettent vers
`conversation:<id>` SEULE, que l'invité quitte en sortant de l'écran : aucun
d'eux n'était exposé. L'exposition venait du lot de la veille, qui avait fait
adresser les rooms PERSONNELLES sur **un seul** de ces chemins.

### Ce que « la source » cachait

Deux lois se touchent à cet endroit, et le défaut tombait entre elles :

| loi | sa phrase |
|---|---|
| `translationReaders` | qui **PEUT lire** ce message |
| `loadLiveAudience` | qui on **ADRESSE** |

L'issue a nommé « source » celle qui porte le mot *lecteur*, parce que le défaut
se raconte en termes de droit de lecture. Mais le droit de lecture était intact :
c'est l'ADRESSE qui s'était élargie.

> **Avant de corriger « à la source », demander laquelle des lois que le défaut
> traverse a CHANGÉ.** Un défaut se raconte dans le vocabulaire de la règle
> violée, et ce vocabulaire désigne la loi la plus ÉVOCATRICE, pas la loi
> modifiée.

### Le coût qu'on évite en posant la question

Corriger `translationReaders` aurait ajouté un scan complet de participants
**sur le chemin nominal de toute traduction** — sa branche `kind: 'room'` est le
cas dominant, et son scan actuel est volontairement rétréci au point de ne rien
rendre. Pour un défaut qui n'existe que sur l'édition.

Corriger la loi d'AUDIENCE coûte **une colonne** sur un scan qui tourne déjà, et
**zéro requête** quand personne n'est entré par un lien. La bonne source est
aussi la moins chère — ce n'est pas une coïncidence : elle est celle qui a bougé,
donc celle qui paie déjà pour la question.

### Et le choix de forme qui va avec : deux noms, pas une option

La capacité neuve pouvait être une option de la loi existante. Elle ne l'est pas :

- option à défaut **large** ⇒ le défaut gagne par omission, et le prochain
  composeur d'audience ne sait pas qu'il avait un choix à faire ;
- option à défaut **étroit** ⇒ une douzaine d'émetteurs changent de sens en
  silence, dont la jonction de room et la file hors ligne, qui veulent
  légitimement le sur-ensemble.

Deux fonctions nommées — « qui est MEMBRE ? » et « à qui a-t-on le droit de
SERVIR ? » — font que le site d'appel choisit en LISANT. C'est la même raison
qui a fait exister `bridgeComputed` / `bridgeNotComputed` plutôt qu'un booléen.
