## Une population peut être TAISIBLE sans que son contenu soit SECRET — et confondre les deux fait écrire une garde du mauvais registre (2026-12-05, #20971)

#20971 rangeait quatre populations sous une même phrase : « ceux qui n'ont pas le
droit de LIRE le message ». Trois le sont (lien échu, actif-et-banni, sous le
plancher d'historique). La quatrième ne l'est pas, et c'est mesurable en une
commande :

```
grep -rn "messageRequestAt" services/gateway/src/routes/conversations/
→ aucun refus ; les occurrences sont des `select:` et des types
```

**La boîte de demandes existe POUR que le destinataire lise.** Son module le dit
en tête : les médias sont floutés, le texte est visible, et « Répondre » vaut
accord (#16053). Le texte n'est donc pas un secret pour ce lecteur.

Ce qui est vrai, c'est que la demande ne doit pas s'ANNONCER : « ni bannière, ni
mention, ni réponse ne la lui annoncent » (#14107). `GET /mentions/me` est un
canal d'annonce en mode PULL — il sortait la demande de sa boîte pour la poser
dans la liste des choses qui réclament l'attention du destinataire.

> **Deux registres, deux gardes, deux polarités d'erreur.** Une garde de
> CONFIDENTIALITÉ échoue en montrant moins ; une garde de COHÉRENCE DE CANAL
> échoue en annonçant moins. Écrire la première là où il fallait la seconde
> laisse au dépôt une protection qui ANNONCE plus qu'elle ne tient — exactement
> ce que le cycle 124 a payé dans l'autre sens (« un champ de service qui
> DÉCLARE une restriction ne la fait pas respecter »).

La question à poser à une énumération de populations n'est donc pas seulement
« sont-elles toutes là ? » (leçon 261) mais **« sont-elles là pour la même
raison ? »** — et elle se répond en cherchant, pour chacune, le site qui REFUSE.
Celle-ci n'en avait aucun.

### Le corollaire outillé : le bon prédicat peut avoir la mauvaise granularité

`pendingRequestUserIds` porte exactement la règle qu'il fallait, et l'employer
ici aurait été faux. Il répond « quels UTILISATEURS taire dans UNE
conversation » ; le lecteur de l'inbox est UN, sur PLUSIEURS conversations. Son
`User.id` serait entré dans l'ensemble dès qu'une SEULE de ses conversations
porte une demande, et toutes ses mentions seraient tombées — un témoin vert pour
une raison fausse, et une régression sur le cas nominal.

> **Avant de réutiliser un prédicat partagé, lire la QUESTION qu'il répond, pas
> seulement la règle qu'il porte.** « La demande en attente » est la règle ;
> « dans cette conversation, qui taire ? » est la question. Le site qui avait la
> bonne question était la CLAUSE (`viewerRequestClause`), pas le prédicat.

### Et composer deux clauses partagées n'est pas les additionner

`viewerRequestClause` porte une clé `OR`. `PARTICIPATION_VIVANTE` aussi
(`unsetOrNull('bannedAt')`), et son doc-comment l'écrit : « un `where` qui a déjà
le sien passe par `AND` ». Les étaler côte à côte fait gagner la seconde en
SILENCE.

Mesuré, en mutant `AND: [viewerRequestClause('exclude')]` en
`...viewerRequestClause('exclude')` : **trois témoins tombent sur deux suites**,
dont celui du lecteur actif-et-banni que #20969 venait de poser.

> Une loi qui publie sa FORME publie aussi sa règle de COMPOSITION, et la lire
> fait partie de la reprise. Sans quoi le lot d'après retire la garde du lot
> d'avant sans qu'un seul témoin ne rougisse **dans sa propre suite** — et c'est
> le témoin de l'AUTRE lot qui le dit, donc seulement si on le rejoue.
