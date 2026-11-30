# #20987 — `typing:stop` : la garde posée là où l'E/S a lieu, et l'identifiant borné

**2026-11-29.** Issue ouverte par une autre session (audit de la famille frappe /
accusés), **re-mesurée fait par fait dans la source** avant d'écrire une ligne —
les quatre affirmations sont vraies.

| fait | vérifié |
|---|---|
| `typing:start` compte son débit, `typing:stop` ne compte rien | un SEUL `checkLimit` dans `StatusHandler.ts` (ligne 256, dans `handleTypingStart`) |
| `SocketTypingSchema.conversationId` est un `z.string()` NU | oui, et c'est le seul du fichier : `SocketViewingSchema` porte `.min(1).max(128)` |
| `normalizeConversationId` ne met en cache que les SUCCÈS | oui — `return conversationId` sans `set` sur le chemin négatif |
| la garde annoncée « avant toute E/S » s'exécute APRÈS | oui — `normalizeConversationId` ligne 412, `retractTypingIn` ligne 417 |

## Ce que le lot fait, et dans quel ordre de valeur

### 1. La garde vit là où l'E/S a lieu

`retractTypingIn` affirme dans son doc-comment rendre la main « BEFORE any
I/O », et **c'est vrai d'elle** : sans entrée de suivi, elle sort sur une lecture
de carte. C'était faux de son **APPELANT**.

> Forme du cycle 103 : ce n'est pas le gestionnaire qui est faux, c'est la couche
> au-dessus qui rend sa précondition inatteignable. Le doc-comment dit vrai de la
> fonction qu'il décrit et faux de l'endroit où elle est appelée.

Une ligne, avant la normalisation :

```ts
if ((this.activeTypers.get(socket.id) ?? []).length === 0) return;
```

Elle est **strictement correcte** parce que `retractTypingIn` apparie sur l'id
STOCKÉ au `typing:start` : un socket sans aucune entrée n'a rien à retracter,
quel que soit l'id reçu. Pas besoin de le résoudre pour le savoir.

### 2. L'identifiant est borné

`.min(1).max(128)`, la borne que son voisin tient déjà pour la même donnée.
**C'est le seul des correctifs qui ferme la TRAME** : la garde empêche la requête
base, elle n'empêche pas Zod de traverser un mégaoctet par paquet, ni
`typing:start` de le faire.

### 3. Aucun plafond de débit n'est AJOUTÉ à `typing:stop`, et c'est raisonné

L'issue le proposait comme l'un des trois correctifs. Avec la garde ci-dessus,
il n'a plus de défaut à garder :

- un `stop` qui ne retracte rien coûte **une lecture de carte** ;
- un `stop` qui retracte quelque chose **exige un `typing:start` antérieur** —
  lequel est compté.

L'asymétrie d'amplification se referme donc d'elle-même. Un second seau serait
une garde sans défaut à garder, c'est-à-dire du code mort qui se périme.

## Le témoin existant nommait la bonne propriété avec les mauvaises observations

`StatusHandler.test.ts` portait « does no I/O and emits nothing for a stop that
has no matching start » — écrit pour exactement cette propriété, incapable de la
voir. L'issue relevait DEUX raisons ; il y en a **TROIS**, et la troisième rend
les deux premières indécidables :

1. il passait un ObjectId, donc le vrai résolveur court-circuite ;
2. il n'assertait que `participant.findMany` et `user.findUnique`, jamais
   `conversation.findUnique` ;
3. **ce harnais MOCKE `normalizeConversationId`** — donc même avec un identifiant
   inconnu, aucune requête n'aurait eu lieu dans le test.

> **Le niveau d'observation honnête d'un harnais qui mocke l'E/S n'est pas « la
> requête a-t-elle eu lieu ? » mais « ce qui la fait a-t-il été APPELÉ ? »** — et
> ici les deux coïncident avec la propriété voulue, puisque rendre la main avant
> l'E/S, c'est ne pas appeler ce qui la fait.

Le témoin est CORRIGÉ (une assertion ajoutée), pas dupliqué, et un témoin dédié
porte la propriété sous un identifiant inconnu.

## Ce que le lot ne fait PAS : le cache négatif, et sa mesure

L'issue demandait de **mesurer combien d'appelants bénéficieraient** du cache
négatif avant de choisir. Mesuré : **~17 sites de production** appellent
`normalizeConversationId`, presque tous sur un chemin socket où l'id vient du
client (`StatusHandler` ×2, `ConversationHandler` ×2, `MessageHandler`,
`ReactionHandler`, `LocationHandler` ×3, `ContentCaptureHandler`,
`ConversationViewingHandler`, `afterReadDepartureWiring`, `deliverTextTranslation`,
`MeeshySocketIOManager` ×5).

Le cache négatif protégerait donc les dix-sept ; la garde de ce lot en protège
un. **Et pourtant il ne se pose pas ici**, pour une raison que l'issue n'avait
pas : le cache positif est justifié « immutable » — une correspondance
identifiant → id ne change jamais. **Un négatif n'est pas immutable** : une
conversation peut être créée plus tard avec cet identifiant, et un négatif en
cache la rendrait injoignable par son identifiant pour toute la durée de vie de
l'entrée. C'est une décision de fraîcheur (TTL, invalidation à la création), pas
une ligne — d'où **#21009**.

## Preuve

| mesure | résultat |
|---|---|
| RED, garde | le témoin dédié tombe ; celui du chemin NOMINAL passe des deux côtés — et le dire est ce qui distingue un RED prouvé d'un RED supposé |
| RED, borne | **3 des 6** tombent ; les 3 qui passent sont ceux qui doivent passer dans les deux sens |
| `tsc --noEmit` (passerelle) | **0** |
| `src/socketio` + `src/validation` + les 2 gates de taille | **221 / 221 suites, 3 362 / 3 362 témoins** |

Dimensions mûres : sécurité (1) et performance (2) sur ce chemin. Restante :
#21009 (le cache négatif et sa fraîcheur), qui porte les seize autres sites.
