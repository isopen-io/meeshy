## Un 500 ne sert jamais le texte d'une exception interne

**Date** : 2026-12-19 · **Issue** : #24770 · **Dimension** : 1 (Sécurité)

### Contexte

Un 500 dit « je ne m'attendais pas à ça ». Par construction, le `message` de
l'exception qui l'a provoqué n'a donc pas été écrit pour un client : c'est un
chemin disque, une contrainte Prisma, une adresse ZMQ, la phrase d'une
bibliothèque tierce. Le servir publie l'intérieur du serveur dans une charge
HTTP que n'importe quel appelant lit.

Vingt-huit sites de la passerelle le faisaient, relevés par le balayage de ce
lot. Le côté translator avait déjà fermé sa moitié (QA de #18692).

### Décision

**Le texte servi sous un 500 est un libellé FIXE. Le détail reste au journal.**

Cela vaut des deux champs de l'enveloppe — `errorResponseSchema` déclare `error`
ET `message`, et `sendError` pose toujours le second — et des trois portes qui
mènent à un 500 :

| porte | ce qui la ferme |
|---|---|
| `sendInternalError(reply, error, options)` | libellé fixe en 2ᵉ argument, `options.message` fixe |
| `sendError(reply, 500, error, options)` | idem |
| `reply.status(500).send({ … })` écrit à la main | `error` et `message` fixes dans le littéral |

**Pas d'exception en développement.** Deux sites échangeaient le libellé contre
le texte de l'exception sous `NODE_ENV !== 'production'` / `config.isDev`, dont
le gestionnaire d'erreurs GLOBAL de `server.ts` — le repli de toute requête non
rattrapée, donc le site le plus exposé de la famille. Les deux ont un
`logger.error` quelques lignes plus haut qui garde le message, la pile et le
nom : l'échange n'ajoutait rien au développeur, et il faisait dépendre d'une
variable d'environnement la non-publication de l'intérieur du serveur.

**Une erreur TYPÉE du produit n'est pas visée.** Un `BaseAppError` et ses
dix-neuf sous-classes portent une phrase écrite POUR le client, et son statut
n'est pas 500 : `sendBadRequest(reply, error.message)`, `sendError(reply,
error.status, error.message)` et la branche `AudioTranslateError`
d'`errorResponse` restent inchangés. La ligne de partage est le STATUT, pas la
provenance du texte.

### Alternatives écartées

- **Faire refuser `sendInternalError` au type.** Un paramètre typé en union de
  littéraux casserait ses 639 appels, et trois gardes partagées lui passent
  légitimement une variable (`receipts.ts`, `pack-routes.ts`,
  `middleware/authorize.ts`).
- **Un cliquet sur la forme fautive** (`sendInternalError(reply, error.message`).
  C'est l'ancre du relevé de l'issue, et elle ne voyait que neuf des
  vingt-huit sites. Une liste NOIRE porte la seconde affirmation que personne
  ne vérifie : « ce sont LES formes qui fuient ».

### Conséquences

- `__tests__/security/internal-error-text-sweep.ts` exige une forme SÛRE — un
  littéral, ou un gabarit sans interpolation — et rapporte tout le reste, y
  compris ce qui est sûr. Quinze sites sont PUBLIÉS avec leur résolution écrite
  (paramètre de garde partagée, champ d'un résultat de service, statut
  variable) ; aucun ne porte d'issue, parce que c'est un inventaire de RÔLES et
  non une dette reportée.
- Sa portée est le PAQUET (`services/gateway/src`), moins `utils/response.ts` —
  le producteur lui-même — et les répertoires de témoins. Déclarer `routes/`
  aurait été une affirmation à maintenir, vraie au 2026-12-19 et muette le jour
  où un service rend un 500.
- Les témoins de VALEUR SERVIE restent nécessaires à côté du cliquet de SOURCE :
  le balayage lit un littéral, eux seuls traversent le sérialiseur. Cinq
  d'entre eux GELAIENT la fuite (`expect(body.error).toBe('ZMQ timeout')`) et
  quatre ne regardaient que `statusCode`, donc ne pouvaient pas tomber.
- **Un client branche BIEN sur le texte d'un 500, et il a fallu le mesurer pour
  le savoir.** Le premier jet de cette décision affirmait l'inverse, en
  recopiant des doc-comments au lieu de regarder. Mesuré :
  `apps/web/src/lib/api/admin-packs-registry.ts:140` lit
  `failure.status === 500 && failure.error === 'audit-unavailable'` — et c'est
  le SEUL site des trois clients qui le fasse. Son homologue serveur
  (`routes/admin/packs-registry.ts`) sert ce texte LITTÉRALEMENT et n'est pas
  touché par ce lot ; il figure dans l'inventaire publié du cliquet. Les
  occurrences de « Unknown error » relevées sur Android sont des défauts
  CLIENTS pour une valeur serveur ABSENTE, jamais la lecture d'une valeur
  servie. La rétrocompatibilité (#9223) est donc tenue, mais pas pour la raison
  d'abord écrite : elle l'est parce que les vingt-huit libellés changés ne sont
  lus par personne, pas parce qu'aucun libellé ne l'est.
  *Limite de cette mesure* : elle a été faite sur les formes de COMPARAISON
  (`===`, `.includes(`, `.startsWith(`, `.match(`) et sur `status === 500` ;
  un client qui dériverait la même décision autrement n'y paraîtrait pas.
- **Le web avait déjà tiré la même conclusion de son côté** (#5650) :
  `apps/web/src/components/list-states.tsx` a cessé de rendre `error.message`
  sur son écran d'erreur de liste, et son commentaire nomme exactement la
  raison de ce lot — « une fuite d'interne quand la chaîne nomme une contrainte
  ou une table ». Le client s'était protégé de ce que le serveur lui envoyait ;
  ce lot ferme la source.

### Ce qui reste

`attachments/translation.ts` et les deux gardes partagées de
`routes/admin/game-seasons.ts` et `packs-registry.ts` servent un texte résolu
par leurs appelants. Tous leurs appels de production passent aujourd'hui un
littéral — c'est vérifié, et c'est écrit dans l'inventaire du cliquet. Un appel
futur qui y passerait un `error.message` ne ferait tomber aucun témoin : le
balayage ne résout pas un paramètre. C'est la limite du cliquet, et elle est
écrite plutôt que supposée.
