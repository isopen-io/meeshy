# Le registre des regards d'une socket est plafonné, dans ses DEUX exemplaires (2026-12-13, #23700)

## Contexte

`ConversationViewingHandler` tient les conversations qu'une socket regarde dans
deux exemplaires depuis #23599 :

- la carte d'**INSTANCE** — `bySocket[…].conversationIds`, plus son index
  inverse `byConversation` ;
- le **SAC** de grappe — `socket.data[SOCKET_VIEWING]`, que
  `@socket.io/redis-adapter` sérialise et publie sur le pub/sub Redis à chaque
  réponse `FETCH_SOCKETS` touchant une room de cette socket.

**Ni l'un ni l'autre n'avait de plafond.** Son frère immédiat en a un, avec la
raison qui vaut ici mot pour mot :

```
/** Ouvertures retenues au plus par socket en attente d'authentification (#9047). */
export const MAX_PENDING_OPENINGS = 3;
// « Un écran n'affiche qu'une conversation à la fois ; seules les dernières
//   ouvertures comptent. »
```

Un client qui émet `viewing:start` et jamais `viewing:stop` — version ancienne,
plantage, défaut — accumule jusqu'à 60 identifiants par minute
(`SOCKET_RATE_LIMITS.CONVERSATION_VIEWING`) pour toute la vie de sa socket.

**L'accumulation MÉMOIRE est antérieure à #23599** : `conversationIds`
grossissait déjà pareil, et le coût était une `Map` en mémoire. Ce qui est NEUF
est que cette liste, **contrôlée par le client**, est désormais sérialisée et
publiée sur le pub/sub — y compris par les lectures de la loi de frappe (#21081)
sur le salon global, dont le dépôt dit qu'il contient à peu près toutes les
sockets de la grappe (#21124). Mille identifiants de 24 hex font ~27 Ko par
socket et par réponse. La part TRANSPORT est latente à N = 1
(`numSub <= 1 ⇒ return localSockets` dans l'adaptateur) ; la part MÉMOIRE est
présente aujourd'hui.

## La décision

**Un plafond de 3 conversations par socket, appliqué aux deux exemplaires, et
l'éviction se RÉTRACTE.**

### 1. La valeur est DÉRIVÉE de ce que les clients annoncent

Elle n'est pas empruntée à `MAX_PENDING_OPENINGS`, bien qu'elle vaille la même
chose. Mesuré sur les deux clients qui émettent ce verbe :

| client | ce qui annonce | combien à la fois |
|---|---|---|
| iOS | `ConversationViewingReporter.viewingConversationId`, un `String?` | **UNE** — les scènes multiples (`UIApplicationSupportsMultipleScenes`) partagent le singleton, donc l'iPad à deux fenêtres n'en annonce toujours qu'une |
| web | `holders`, alimenté par le seul `useConversationViewing` de `routes/thread.tsx` | **UNE**, DEUX le temps d'une transition de fil (le compteur existe pour cela) |

Nominal 1, transition 2, le troisième cran est la marge.

### 2. Le plafond s'applique par le site qui EFFACE les deux exemplaires, pas par celui qui les écrit

**L'issue prescrivait `track`, et la mesure l'a retourné.** Sa contrainte était
juste : plafonner le seul sac ferait DIVERGER les deux exemplaires, et c'est
l'invariant sur lequel #23599 s'appuie (« un SEUL site écrit les deux, donc
leur divergence est structurellement impossible »). Mais `track` est
**SYNCHRONE**, et un plafond qui se contente d'y laisser tomber la plus ancienne
entrée introduit le symptôme que toute cette feature existe pour supprimer :

| ce qui devrait éteindre le point | ce qu'il fait d'une entrée tombée en silence |
|---|---|
| le `viewing:stop` ultérieur du client | `retract` ne diffuse que pour les conversations que la carte porte ENCORE (`leaving`) ⇒ **rien** |
| le départ de la socket | `handleSocketDisconnecting` rétracte `[...viewing.conversationIds]` ⇒ **rien** |
| une péremption côté client | aucune — `viewing:activity` « n'allume aucun point, il fait pulser ce qui est déjà là » (`apps/web/src/components/avatar.tsx`), et `arrive` ne se défait que par `leave` / `replace` / `clear` |

Le point « ici » resterait donc **ALLUMÉ** chez les pairs jusqu'à leur prochain
instantané, c'est-à-dire la prochaine ouverture d'écran ou reconnexion. C'est
le symptôme de #23699, fabriqué par le correctif d'un défaut de mémoire.

D'où `evictViewedBeyondCap`, appelée dans `start` juste avant `track`, qui
délègue à **`retract`** — le site unique qui efface les deux exemplaires via
`untrack` (carte, index, sac), puis diffuse la rétractation **sous la même règle
qu'une fermeture d'écran** : un autre appareil du compte qui tient encore
l'évincée la TAIT (`isHereGiven`).

Trois propriétés tombent gratuitement de ce choix :

- l'invariant de non-divergence est **renforcé**, pas contourné : aucun nouveau
  site n'écrit ni n'efface le registre ;
- un plafond légèrement trop bas devient **sûr** : un client légitime perdrait
  au pire un point « ici » qu'un instantané rétablit, jamais un point fantôme
  que rien n'éteint ;
- l'éviction est **bornée** à l'ouverture, seul chemin qui fasse grossir le
  registre (`afterAuthentication` rejoue ses ouvertures en attente par ce même
  `start`).

### 3. Le plafond compte des CONVERSATIONS, pas des gestes

Une ouverture déjà tenue ne fait rien grossir, donc n'évince rien — iOS
ré-émet `viewing:start` sur une conversation déjà courante par contrat (« le
serveur est idempotent »), et le web le fait à chaque `announceAll` de
reconnexion ou de retour au premier plan. Compter les gestes ferait de ce
contrat une rétractation.

L'ordre d'un `Set` étant celui de l'insertion, la tête est la plus ancienne.

## Ce que le lot ne fait pas

- **Il ne ferme pas #23699** (un sac périmé sur un nœud bloqué silence les
  rétractations du compte) : le plafond borne la TAILLE du registre, pas sa
  FRAÎCHEUR.
- **Il ne ferme pas #23701** (le `handshake` complet, créances comprises,
  voyage sur le pub/sub à chaque lecture de grappe) : ce que ce lot borne est la
  part du sac que le dépôt contrôle, pas le contenu que l'adaptateur ajoute.

## Alternatives rejetées

| alternative | pourquoi non |
|---|---|
| plafonner le seul sac | fait DIVERGER les deux exemplaires — l'invariant de #23599 |
| plafonner dans `track`, sans rétracter | fabrique le point fantôme de #23699 (voir § 2) |
| refuser l'ouverture au-delà du plafond, au lieu d'évincer | un client légitime en transition verrait son NOUVEL écran muet, et le symptôme serait permanent : le registre resterait coincé sur trois écrans morts. Évincer la plus ANCIENNE suit ce que l'utilisateur regarde |
| une péremption par entrée (TTL) | c'est #23699, et elle exige une horloge dans le sac que #23599 rejette pour le registre lui-même ; elle coûte une écriture sur le chemin du pouls de 2 s, gardé à zéro lecture |
| un plafond plus haut (8, comme `AfterReadDepartureTracker`) | aucun besoin mesuré ne le demande (§ 1), et la part transport se paie par socket et par réponse |

## Preuve

`services/gateway/src/socketio/handlers/__tests__/ConversationViewingHandler.viewingCap-23700.test.ts`
— 8 témoins, dont **deux attestent le comportement d'AVANT le lot** (sous le
plafond rien ne bouge, une réouverture n'évince rien) et restent verts sous les
mutations qui font tomber les autres : c'est leur rôle.

**Chaque exemplaire a son témoin, et le discriminant est la lecture de grappe** :
le sac se lit par `readViewedConversations` ; la carte d'INSTANCE ne se lit que
lorsque la lecture de grappe TOMBE, seul régime où le verdict de la sonde ne
peut venir que d'`isHereLocally`, donc de `byConversation`.

Cinq mutations, chacune faisant tomber un ensemble DIFFÉRENT :

| mutation | ce qui tombe |
|---|---|
| plafonner le seul sac | 2 — la carte d'instance **et** la rétractation |
| évincer les deux, en silence | 1 — la rétractation seule |
| rétracter sans la règle des autres appareils | 1 — cette règle seule |
| plafond à 2 | 7 — dont les deux témoins d'avant le lot |
| retirer la garde « déjà tenue » | 1 — le plafond compte des gestes |

Famille : #21081 (constat C8), #23598, #23599, #23600, #23699, #23701.
