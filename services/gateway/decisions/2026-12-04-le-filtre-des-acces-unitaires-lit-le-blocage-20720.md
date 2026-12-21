## Le filtre des accès unitaires lit le blocage, et la référence ne survit pas au blocage

- **Date** : 2026-12-04
- **Issue** : #20720 (suivi de #20717, famille #7184, #7416, #20576)
- **Statut** : appliquée

### La décision

1. **`buildViewerVisibilityFilter` lit la séparation et la pose dans le filtre.**
   Les quatre accès unitaires qu'il garde — et lui seul — refusent désormais un
   lecteur séparé de l'auteur, dans les deux sens du blocage, `PUBLIC` comprise :
   `PostService.getPostById`, `recordMediaDownloads`, `recordView`,
   `recordEngagementBatch`.
2. **Une référence n'ouvre pas le contenu d'un auteur dont un blocage sépare le
   lecteur** (`resolveReferenceAccess` rend `none`). C'est la voie de SECOURS que
   deux de ces accès emploient en relisant SANS filtre, et un troisième la
   partage (`readableEngagementTarget`).
3. **`deletePost` ne porte aucune règle de blocage**, et c'est écrit chez lui.

### Pourquoi la délégation de #7184 ne tenait pas

`viewerAudience.ts` écrivait depuis #7184 que le blocage des accès unitaires
appartenait à `canUserConsumePost`. Mesuré le 2026-11-27 : **aucun de ces quatre
appelants n'appelle ce verdict** — `PostService` n'importe de `postVisibility`
que `isEphemeralPostType` et `RepostPassage`. Et #20717, en faisant enfin recevoir
la règle au délégataire, a rendu la phrase PLUS crédible sans la rendre vraie :

> Une phrase de délégation dit une INTENTION, jamais un état. Quand le délégataire
> finit par recevoir la règle, la phrase cesse d'être vérifiable par la seule
> lecture du délégataire : il faut vérifier que l'appelant l'APPELLE.

Les deux raisons écrites du refus de #7184 sont renversées :

| raison de #7184 | ce qui la renverse |
|---|---|
| « une règle d'audience de LISTE sur le chemin d'un post nommé » | la séparation n'est pas une règle d'audience : c'est un refus d'accès, qui vaut quelle que soit la visibilité |
| « deux lectures à chaque suppression » | `deletePost` n'appelle PAS ce filtre — le coût invoqué portait sur un appel qui n'existe pas |

### Le scénario fermé

Alice publie en `PUBLIC`, puis bloque Carol. Carol tient l'identifiant
(notification d'avant le blocage, lien partagé, cache client). Avant ce lot,
`GET /api/v1/posts/<id>` rendait **200** et le contenu ; `POST /posts/<id>/view`
comptait la vue et **faisait apparaître Carol dans la liste des vues d'Alice**.
Le blocage n'empêchait pas la lecture, et laissait le lecteur bloqué **se
signaler à la personne qui l'avait bloqué**.

### CE QUE CE LOT NE FERME PAS, ET QU'IL FAUT DIRE ICI (correction du 2026-12-04, audit adversarial)

**Le récit ci-dessus — « `GET /api/v1/posts/<id>` rendait 200 et le contenu » — reste
vrai SANS JETON après ce lot.** La route est montée en `optionalAuth`
(`routes/posts/core.ts`), et un visiteur sans compte passe par
`mayServePostToAnonymous` (publication `PUBLIC`, vivante, auteur actif). Carol lit
donc le contenu public d'Alice en se déconnectant.

Ce que ce lot ferme réellement, et c'est la moitié qui compte, est le volet
d'**IDENTITÉ** : plus de ligne `PostView`, plus de `PostMediaDownload`, plus de
`PostEngagement` nominative — **Carol ne se SIGNALE plus**, et c'est le défaut que
l'issue décrit comme le pire (« le blocage laisse le lecteur bloqué se signaler à
la personne qui l'a bloqué »). La voie anonyme ne le restaure pas :
`anonymousReach.ts` n'écrit qu'un `AnonymousPostOpen(postId, readerKey)` dont la
clé est un HMAC, sans aucune identité ; elle laisse seulement gonfler des
compteurs agrégés, ce que tout visiteur peut déjà faire.

> Il faut l'écrire ICI, sous peine qu'une prochaine passe lise « le blocage ferme
> la lecture » dans ce document et s'appuie dessus. Un décision-record qui
> raconte le défaut par son scénario le plus parlant doit dire quelle moitié du
> scénario il a refermée.

### La décision du point 3 de l'issue, prise explicitement

**Le blocage ferme la voie de la référence.** Être nommé est un acte de l'auteur ;
le blocage est un acte POSTÉRIEUR du même auteur, qui révoque le premier. C'est la
doctrine que #20205 et #20216 appliquent déjà au commentaire — « la liste le tait,
un identifiant gardé d'avant le blocage ne rouvre pas une action dessus » — et une
référence gardée d'avant le blocage est le même objet. Dans l'autre sens aussi :
le lecteur qui a bloqué l'auteur ne veut pas de son contenu.

La règle vit dans `resolveReferenceAccess`, le site UNIQUE du verdict de
référence, et non chez ses trois appelants : écrite trois fois, elle divergerait
trois fois. `ReferenceAccessPost.authorId` devient **REQUIS**, donc un quatrième
appelant qui l'oublie **ne compile pas** — c'est le compilateur qui tient la liste
des sites, pas un commentaire. Il a d'ailleurs nommé les deux sites à corriger.

### Coût

Deux lectures de plus dans un `Promise.all` qui en faisait déjà cinq : **la
latence ne bouge pas** — cela vaut de `viewerAudience.ts`, et de lui seul.
Dans `resolveReferenceAccess`, la lecture de blocage était SÉRIELLE, et
`getPostById` comme `recordView` la payaient même sur une publication que le
filtre venait de rendre, donc d'un auteur déjà prouvé non séparé : un
aller-retour de plus sur le chemin nominal. Corrigé par #21499
(`separationCleared`) : seule la voie de la référence, relue sans filtre, lit
le blocage — une lecture indexée de plus, et **aucune** quand le lecteur est
l'auteur. Banc : `.amsf/benchmarks/gateway-ouverture-publication.md`.

La clause que le filtre pose fait de surcroît ce qu'un contrôle d'auteur écrit à
la main sur le chemin unitaire ne ferait pas : elle retire aussi la **COPIE** d'un
contenu éphémère par `snapshotAuthorId`.

### Fermé sur l'échec

`blockedIdsAroundViewer` propage son échec : aucun filtre n'est servi, l'appelant
répond 500, jamais un contenu. Sur la voie de la référence, `isBlockedWithAny`
rend `true` sur l'échec, donc le verdict est `none` — qui converge avec le `catch`
d'origine de cette fonction.

### Preuve

| témoin | ce qu'il garde |
|---|---|
| `services/gateway/src/services/posts/__tests__/viewerAudienceSeparation-20720.test.ts` | la loi du filtre, **évaluée** contre des documents (`matchesMongoWhere`) : les deux sens, la copie éphémère, le contrôle positif, fermée sur l'échec, rien lu pour un anonyme |
| `services/gateway/src/services/posts/__tests__/referenceAccessSeparation-20720.test.ts` | la loi de la référence : vivant, expiré à fenêtre ouverte, les deux sens, fermée, rien lu quand le lecteur est l'auteur |
| `services/gateway/src/__tests__/unit/services/posts/unitaryAccessSeparation-20720.test.ts` | **un témoin par accès**, `where` réellement évalué (`findFirstIn`), avec contrôle positif chacun — et le témoin de COÛT qui gèle l'absence de règle sur `deletePost` |

Rouge prouvé par mutation : la liste de séparation remise à `[]` fait tomber 13
témoins ; la lecture de blocage retirée de la référence en fait tomber 10.
