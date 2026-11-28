## Un compteur de non-lus qu'on n'a pas pu calculer se TAIT

**Date** : 2026-11-28 · **Issue** : #20825 · **Statut** : appliqué

### Contexte

Quatre sites du calcul de non-lu fail-open, chacun avec sa raison écrite et
juste : `computeUnreadCounts`, `readUnreadCountsForParticipants`,
`readUnreadCountsForUser` et `readUnreadCount` rendaient `0` (ou une carte de
zéros aux mêmes clés) sur tout échec base, parce qu'« un badge à 0 est faux, un
écran qui explose est pire ».

Le savoir servi était donc un ENTIER, **et un entier ne peut pas dire « je ne
sais pas »**. Un zéro de repli et un vrai zéro sont la même valeur.

Conséquence mesurée : sur un accroc Mongo (élection de primaire, épuisement du
pool, disjoncteur), `conversation:unread-updated` partait en
`{ unreadCount: 0, bridge: null }` — « j'ai calculé : tu n'as rien de non lu, et
tu n'as aucun pont ». iOS descend alors sa pastille d'icône d'app
(`recomputeTotalUnread`), le web efface sa surcharge optimiste
(`clearOverride`), et rien ne revient corriger : cet événement est le seul signal
vivant qui bouge la pastille, et la liste web tourne en `staleTime: Infinity`.
C'est le mal exact que le contrat à trois états du cycle 63 existe pour
empêcher — rentré par la couche du COMPTEUR au lieu de celle du PONT, donc
invisible à ce contrat.

### Décision

Le verdict d'une lecture de non-lu a **DEUX valeurs**, déclarées dans un module
FEUILLE (`services/unreadCountOutcome.ts`, zéro import) que
`services/unreadCountsCore.ts` ré-exporte :

```ts
export type UnreadCountOutcome = number | typeof UNREAD_COUNT_UNAVAILABLE;
```

| valeur | ce qu'elle dit | ce que l'appelant fait |
|---|---|---|
| un entier | « j'ai compté » | sert la pastille, et le pont qui la qualifie |
| `UNREAD_COUNT_UNAVAILABLE` | « je n'ai PAS compté » | se tait, ou demande le repli d'affichage |

**Les CINQ émetteurs de `conversation:unread-updated` et la pastille d'app se
taisent** ; les **quatre lectures REST** demandent le repli par
`displayUnreadCount` / `displayUnreadCounts`, nommé et motivé sur chaque site.

Le repli à zéro n'a donc pas disparu : il a changé de propriétaire. Il est juste
d'une lecture REST (le client vient de la demander, il remplace sa vue entière,
sa prochaine requête corrige) et faux d'une poussée temps réel (elle écrase un
cache autoritaire que rien ne revisitera).

### Alternatives rejetées

- **Emprunter `PlanOutcome<T>`** (`socketio/planOutcome.ts`, `T | null | 'unavailable'`),
  comme l'issue le proposait. Rejeté : il n'existe pas de « pas de compteur pour
  ce lecteur » — tout plancher soumis au calcul a un compteur, ou n'a pas été
  mesuré. L'emprunter ferait porter au type une valeur qu'aucun site ne peut
  produire et dont tous devraient se défendre.
- **Un `{ counts, complete }` par LOT.** Rejeté : `readUnreadCountsForUser`
  échoue PAR CONVERSATION (un `computeUnreadCounts` par conversation, en
  parallèle). Un drapeau de lot aurait fait taire les conversations mesurées
  avec celles qui ne l'étaient pas.
- **Laisser le verdict dans `unreadCountsCore.ts`.** Rejeté après MESURE : ce
  fichier tire le graphe du comptage, et l'importer pour lire un discriminant de
  type annule l'import paresseux que `conversationUnreadBadge` pose exprès — 39
  suites cessaient de se charger, sur un `enhancedLogger.child` indéfini à cinq
  modules de distance. Un contrat ne doit rien coûter à qui le lit.
- **Omettre `unreadCount` des RÉPONSES REST** plutôt que servir `0`. Rejeté
  parce que MESURÉ impossible : `ReceiptWriteResult.unreadCount` est déclaré
  `Int = 0` côté Android, donc une clé absente y décode en zéro — le mal qu'on
  évite, servi par le défaut du client. Suivi : **#20864**.

### Conséquences

- `MessageReadStatusService.getUnreadCount` / `…ForParticipants` / `…ForUser` /
  `…ForConversations` rendent un verdict, pas un entier. `tsc` a énuméré les
  onze sites qui servent une pastille ; aucun n'a été cherché à la main.
- Les deux orchestrateurs batchés déménagent dans
  `services/unreadCountsBatch.ts` (le dépôt interdit d'ajouter à un fichier hors
  budget ; `MessageReadStatusService.ts` passe de 2 764 à 2 627 lignes).
- `receipts.ts` : le raccourci « aucun non-lu ⇒ ne rien figer », qui RENONCE À
  ÉCRIRE, est désormais gardé par `isUnreadCountKnown(before) && before === 0`.
  Un compteur non mesuré ne prouve rien ; il faisait d'un accusé de lecture un
  no-op silencieux répondant `200`.
- Un destinataire ABSENT de la carte relève du même verdict que l'aveu : le
  contrat du compteur est de rendre une entrée par clé demandée, donc une clé
  manquante est une anomalie, jamais un fait. Les quatre doubles de test qui
  rendaient `new Map()` VIDE ont été alignés sur ce contrat — leur zéro était
  FABRIQUÉ PAR LE DOUBLE, et faisait passer trois témoins de pastille pour la
  mauvaise raison.
