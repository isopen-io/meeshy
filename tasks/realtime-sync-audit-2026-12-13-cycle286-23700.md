# Cycle 286 — le registre des regards d'une socket est plafonné, et son éviction se rétracte (#23700)

## D'où vient ce lot

Du suivi de #23599, qui avait relevé trois dettes en partageant le registre du
REGARD sur la grappe. #23711 (l'écriture du registre des POSITIONS reste par
nœud) était déjà réclamée par une autre branche au moment du relevé —
`node scripts/ci/lot-libre.mjs 23711` rend « TU CÈDES au profit de #23724 » —
donc ce cycle a pris la suivante de la même famille.

C'est le cinquième lot de la famille ouverte par le constat C8 de l'audit de
#21081 (#23598 la frappe, #23599 le regard, #23600 la position, #23711 l'arrêt
d'une position, ici le plafond du regard).

## Le défaut

Les deux exemplaires du registre — la carte d'INSTANCE et le sac de grappe —
n'avaient **aucun plafond**, alors que leur frère immédiat en a un :

```
/** Ouvertures retenues au plus par socket en attente d'authentification (#9047). */
export const MAX_PENDING_OPENINGS = 3;
```

Un client qui émet `viewing:start` et jamais `viewing:stop` accumule 60
identifiants par minute pour la vie de sa socket. La part MÉMOIRE est antérieure
à #23599 ; ce qui est NEUF est que cette liste, **contrôlée par le client**, est
publiée sur le pub/sub Redis à chaque lecture de grappe — salon global compris,
dont le dépôt dit qu'il contient à peu près toutes les sockets (#21124).

## Les trois choses que ce lot a apprises

### 1. Un plafond posé là où la donnée s'ÉCRIT peut fabriquer le défaut voisin

L'issue prescrivait `track`, et sa raison était juste : c'est le site unique qui
écrit les deux exemplaires, donc le seul d'où un plafond ne puisse pas les faire
DIVERGER — l'invariant sur lequel #23599 s'appuie tout entier.

**Mesuré, cette forme fabrique le point fantôme de #23699.** `track` est
synchrone ; y laisser tomber la plus ancienne entrée ne retire rien de ce qui
est déjà sur l'écran des pairs, et **rien ne l'éteindrait plus jamais** :

| ce qui devrait éteindre le point | ce qu'il fait d'une entrée tombée en silence |
|---|---|
| le `viewing:stop` ultérieur du client | `retract` ne diffuse que pour ce que la carte porte ENCORE (`leaving`) ⇒ rien |
| le départ de la socket | `handleSocketDisconnecting` rétracte `[...viewing.conversationIds]` ⇒ rien |
| une péremption cliente | aucune — `viewing:activity` « n'allume aucun point, il fait pulser ce qui est déjà là » |

> **Un plafond est une SUPPRESSION, et une suppression d'état partagé est un
> ÉVÉNEMENT.** La question à poser à tout plafond n'est pas « où cette donnée
> s'écrit-elle ? » — qui rend le site de l'invariant — mais **« qui a appris ce
> que je m'apprête à oublier, et qui le lui dira ? »**. Le premier site est
> celui où le plafond ne peut pas MENTIR ; le second est celui où il ne peut pas
> fabriquer de fantôme, et c'est celui qui EFFACE.

D'où `evictViewedBeyondCap`, qui délègue à `retract` : les deux exemplaires
s'effacent par leur site unique (donc l'invariant est renforcé, pas contourné),
et la rétractation part sous la MÊME règle qu'une fermeture d'écran — un autre
appareil du compte qui tient encore l'évincée la TAIT.

Et une propriété tombe gratuitement : **un plafond trop bas devient sûr.** Un
client légitime y perdrait au pire un point « ici » qu'un instantané rétablit,
jamais un point que rien n'éteint. Un plafond silencieux n'a pas cette grâce —
c'est lui qui aurait exigé la valeur la plus haute possible.

### 2. Une valeur de plafond se DÉRIVE des clients, et les clients se lisent

3 est aussi la valeur du frère, et l'emprunter aurait rendu le même chiffre sans
la même garantie. Mesuré :

| client | ce qui annonce | combien à la fois |
|---|---|---|
| iOS | `ConversationViewingReporter.viewingConversationId`, un `String?` | **UNE** |
| web | `holders`, alimenté par le seul `useConversationViewing` de `routes/thread.tsx` | **UNE**, DEUX en transition |

Le détail qui ne se devine pas : `UIApplicationSupportsMultipleScenes` est
`true` dans l'`Info.plist`, donc un iPad peut afficher deux fenêtres Meeshy — et
cela ne change RIEN au compte, parce que le reporter est un `.shared` par
PROCESSUS, pas par scène. Une lecture du seul plist aurait conclu « deux », et
un plafond dimensionné sur cette lecture aurait été juste par accident.

### 3. Deux exemplaires exigent deux témoins, et le discriminant n'est pas évident

À un nœud, les deux exemplaires sont lus par la MÊME question : la sonde
interroge d'abord la carte locale, puis la grappe — qui, à un nœud, rend le sac
de cette même socket. Un témoin de valeur ne peut donc pas dire LEQUEL des deux
a été plafonné, et plafonner le seul sac resterait vert.

Le discriminant est la **lecture de grappe TOMBÉE** : sous un `io` qui jette,
`isHereGiven` ne peut plus consulter que `isHereLocally`, donc `byConversation`.
C'est le seul régime où le verdict NOMME son exemplaire.

> Même forme que la leçon de #23599 sur les doubles : la question n'est pas
> « mon témoin assert-il la bonne valeur ? » mais **« sous quel régime cette
> valeur ne peut-elle venir que de l'exemplaire que je prétends garder ? »**.

## Gates

- `npx tsc --noEmit` : 0.
- Famille du regard : **8 suites / 91 témoins** verts
  (`ConversationViewing*`, `viewingDeviceRegistry`, `viewing-cross-instance`,
  `conversation-viewing-e2e`, `AuthHandler.viewing-snapshot`).
- **8 témoins neufs**, dont **deux attestent le comportement d'AVANT le lot**
  (sous le plafond rien ne bouge ; une réouverture n'évince rien) et restent
  verts sous les mutations qui font tomber les autres — c'est leur rôle.
- **ROUGE PROUVÉ cinq fois, chaque mutation rendant un ensemble DIFFÉRENT** :
  plafonner le seul sac ⇒ 2 tombent (la carte d'instance ET la rétractation) ;
  évincer les deux en silence ⇒ 1 (la rétractation) ; rétracter sans la règle
  des autres appareils ⇒ 1 (cette règle) ; plafond à 2 ⇒ 7, dont les deux
  témoins d'avant le lot ; retirer la garde « déjà tenue » ⇒ 1.
- `ConversationViewingHandler.ts` : **954 lignes** (882 avant), sous le seuil de
  1 000 au-delà duquel un découpage se justifie.

## Ce qui reste, nommé

- **#23699** — un sac périmé sur un nœud bloqué silence les rétractations de
  tout le compte. Ce lot borne la TAILLE du registre, pas sa FRAÎCHEUR, et les
  deux raisons de structure que #23599 écrivait tiennent toujours (un sac ne
  porte pas d'horloge ; un nœud ne peut pas écrire celui d'une socket qu'il
  n'héberge pas).
- **#23701** — le `handshake` complet, créances comprises, voyage sur le
  pub/sub à chaque lecture de grappe. Ce lot borne la part du sac que le dépôt
  CONTRÔLE ; le contenu que l'adaptateur ajoute vit dans son état privé.
- **#23692** reste ouverte par décision mesurée (l'énumération des
  conversations candidates à l'instantané de reconnexion).

## Une mesure de harnais, en passant

`src/__tests__/security/route-manifest-ratchet.test.ts` est **ROUGE dans la
passe entière des cliquets et VERT lancé seul** (4 témoins). C'est la SIXIÈME
espèce de rouge décrite par le `CLAUDE.md` de la racine (#23657) : la passe
sature la mémoire du conteneur, et ce cliquet monte le serveur ASSEMBLÉ. Le
tableau de cette espèce nommait deux suites ; en voici une troisième, et c'est
exactement ce que la leçon 261 dit d'une énumération — **ce compte se remesure,
il ne se cite pas**. Aucun rapport avec ce lot, qui ne touche aucune route
(`route-manifest.json` inchangé).
