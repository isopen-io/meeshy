# Cycle 301 — la dernière coordonnée d'un partage terminé ne survit nulle part (#23855)

**Date** : 2026-12-14 · **Branche** : `claude/exciting-planck-tx5gno` · **Issue** : #23855
· **Milestone** : « Une conversation chiffrée se lit sur tous mes appareils, navigateur et téléphone »

## Relevé de terrain

`lot-libre.mjs 23855 --moi …` : **LIBRE**. Les deux lots voisins du même audit
(#23899, #23884) sont libres aussi mais **côté CLIENT** — `EndToEndSendSealer`
et l'arrêt iOS vivent dans `apps/ios`, qu'aucun conteneur de session ne compile.
Les prendre aurait livré du Swift non prouvé ; ils sont laissés ouverts, et la
moitié client de #23885 a reçu sa propre issue (#23950).

## Les deux défauts, et ils ne se ressemblent pas

### 1. La coordonnée d'un partage ÉTEINT restait dans le sac de la socket

Une entrée SURVIT à son terme dans la carte d'instance — c'est voulu, c'est elle
qui fait taire les `live-update` d'après. Mais `socket.data` est la PROJECTION
que la grappe lit, et le rattrapage la filtre déjà sur `expiresAtMs` : la
latitude et la longitude y restaient donc **sans aucun lecteur**, jusqu'à la
déconnexion du partageur (jusqu'à huit heures), en voyageant sur le pub/sub Redis
à chaque `fetchSockets` de grappe.

**Les deux extinctions n'écrivaient pas la même chose**, et c'est ce qui a failli
faire passer un correctif à moitié :

| extinction | ce qu'elle faisait du sac |
|---|---|
| terme **ATTEINT** (la minuterie) | **rien du tout** — elle ne passe par aucun `_setSession` |
| terme **AVANCÉ** (`_expireSessionNow` : clôture, bascule e2ee) | le republiait **avec** l'entrée éteinte dedans |

Le filtre de vivacité vit désormais dans `liveWireSessionsOf`
(`liveLocationDeviceRegistry.ts`), avec la projection qu'il borne, et la minuterie
republie.

### 2. Une casse d'identifiant échappait aux extinctions

`OBJECT_ID_REGEX` est `^[0-9a-fA-F]{24}$` : un identifiant en MAJUSCULES est un
ObjectId valide, et `normalizeConversationId` le rendait tel quel. Mongo parse
l'hexadécimal sans regarder la casse, donc **aucune lecture de base n'était
fausse** — ce qui divergeait est l'IDENTITÉ DE CHAÎNE là où le serveur s'en sert
comme clé : le nom d'une room (deux casses = deux audiences disjointes) et les
cartes d'instance qu'une extinction adresse par la forme canonique.

Le repli d'un `identifier` NON résolu n'est pas touché : rien ne dit que sa casse
soit indifférente, et seules les deux voies de SUCCÈS rendent une forme canonique.

## La jumelle, trouvée avant d'avoir livré un no-op

Le correctif posé dans `utils/socket-helpers.normalizeConversationId` **n'aurait
atteint aucun des chemins de ce lot.** `MeeshySocketIOManager` portait une COPIE
PRIVÉE de la fonction, avec son propre cache, son propre plafond et son propre
repli — et c'est elle que reçoivent tous les handlers qu'il câble,
`LocationHandler` compris (`normalizeConversationId: (id) => this.normalizeConversationId(id)`).

> C'est la question du dépôt — *cette entité a-t-elle une JUMELLE ?* — posée au
> bon moment, et la réponse était à deux lignes de la première : le commentaire du
> cache partagé disait déjà « Mirrors the bound already applied to
> MeeshySocketIOManager's private duplicate of this cache ». **La jumelle était
> ÉCRITE dans le fichier que le correctif modifiait.**

La copie privée est **retirée** : la méthode délègue, et son cache part avec elle.
Une règle de normalisation en deux exemplaires est une jumelle divergente dont la
dérive ne rougit pas — et le budget de taille rendait de toute façon l'ajout
interdit sur un fichier à 3 562 lignes (règle 3 du cliquet #4426, tombée).

Les trois témoins du manager qui lisaient le cache privé sont **réécrits**, pas
supprimés : ils attestent désormais ce que le manager DÉCIDE — la casse
canonique, la **projection** de sa lecture (`select: { id, identifier }`, le
témoin que seul un assert sur la REQUÊTE peut porter) et ses deux replis. Le
cache et son éviction sont prouvés chez l'unité partagée.

## ROUGE prouvé trois fois, une par moitié

| mutation | ce qui tombe |
|---|---|
| le filtre de vivacité retiré de `liveWireSessionsOf` | **3** |
| la minuterie ne republie plus | **1** — le terme ATTEINT, seul |
| la casse n'est plus canonisée | **2** — la clôture canonique et la room |

Et un témoin qui ne pouvait pas passer, corrigé avant d'être cru : le harnais
figeait son horloge (`now: () => NOW`), donc le filtre de vivacité du sac était
**toujours vrai** et le témoin du terme ATTEINT aurait échoué sur le code
corrigé. L'horloge suit les minuteries truquées, comme en production.

## Gates

| gate | résultat |
|---|---|
| `npx tsc --noEmit` (passerelle) | **0** |
| témoins neufs | **7** (5 pour les deux défauts, 2 pour la règle de casse chez l'unité partagée) |
| arbre `src/socketio` + `__tests__/unit/socketio` + `__tests__/unit/handlers` | **417 suites / 5 303 témoins verts** |
| `gateway-file-size-budget` (#4426) | **vert** — `LocationHandler` 993, `MeeshySocketIOManager` 3 562 → 3 539 |
| `gateway-test-file-size-budget` (#4531) | **vert** — la réécriture des trois témoins du manager a d'abord fait GROSSIR sa suite (8 158 → 8 162), ce que la règle 3 refuse : le doc-comment a été resserré (8 156) |
| `tsc-never-loaded-tests-ratchet` (#6160) | **vert** — un `TS2698` neuf : `jest.requireActual` rend `unknown`, et son spread est compté ; le paramètre de type le ferme. Rien d'autre ne pouvait le voir, le `tsconfig` de production n'ouvrant aucun fichier de test |
| `gates-transverses.mjs gateway` | **224 / 227**, les 3 rouges étant la famille documentée des binaires absents ⇒ verdict PARTIEL |

## Deux cliquets transverses ont mordu, et aucun ne porte un mot de ce lot

C'est la démonstration de #23775 : `gateway-test-file-size-budget` et
`tsc-never-loaded-tests-ratchet` ne contiennent aucun mot du domaine (« position »,
« live », « casse »), et un choix de gates par domaine ne les aurait jamais joués.
Le second est le plus instructif — le `tsconfig` de production **exclut les
tests**, donc le `tsc --noEmit` joué à chaque lot ne lit aucun des fichiers que
ce lot ajoute.

## Ce qui reste, nommé

- **Le défaut 1 reste LATENT à une seule passerelle** : `N = 1` aujourd'hui
  (`container_name` fixe, aucun `replicas`), donc la coordonnée ne voyageait sur
  aucun pub/sub réel. Il s'ouvre avec #9232 ; le correctif est posé avant.
- **La forme du sac est un INVENTAIRE de champs** (`toWireSession` l'écrit à la
  main pour que `blockRelated` ne voyage pas) : un champ ajouté au modèle ne
  rejoint pas le fil tout seul, et c'est voulu.
- **#23899 et #23884 restent ouvertes**, côté client, hors de portée d'un
  conteneur sans Xcode.
