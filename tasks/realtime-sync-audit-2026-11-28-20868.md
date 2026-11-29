# 2026-11-28 — « Élargir ne fuit pas » est une affirmation PAR LOI, jamais en bloc (#20868)

**Date** : 2026-11-28 · **Branche** : `claude/edited-audience-lien-echu-20868` · **Issue** : #20868

**À la suite de** : #20824, fusionné par la PR #20859 — et d'une implémentation
PARALLÈLE du même lot, menée dans cette session sur `claude/edited-audience-20824`
(PR #20850). Les deux ont convergé sur la même conception ; **une seule a reçu ce
constat, et c'est la seule différence substantielle entre elles.**

## Ce que la collision apprend, avant même le défaut

Deux sessions ont instruit #20824 en parallèle, sans se voir, et ont produit :
la même séparation « l'audience n'est pas le plan de signature », la même
extraction d'un module d'adresse, la même garde de paresse (ne rien lire quand
un plan par lecteur gouverne), chacune trouvée par son propre audit
adversarial. La convergence est un bon signe pour la conception.

**Mais les deux audits n'ont pas trouvé la même chose**, et c'est le point :
celui de #20859 a trouvé la paresse et le budget de taille ; celui de #20850 a
trouvé en plus que l'audience élargie servait du contenu à un porteur de lien
ÉCHU. Le second lot ne « refait » donc pas le premier — il livre son delta.

> **Deux implémentations convergentes ne se valent pas : ce qui les distingue est
> ce que leurs AUDITS ont demandé.** Devant un doublon, la question n'est pas
> « laquelle est la meilleure ? » mais **« qu'est-ce que l'une a mesuré que
> l'autre n'a pas ? »** — et la réponse se cherche dans les constats, pas dans
> le code, qui se ressemble.

Conformément à la doctrine du dépôt (« la correction déjà sur `dev` se garde et
le lot s'y adapte »), ce lot part de `dev` et n'y touche que son delta. La PR
#20850 est fermée sans être fusionnée : fusionner une seconde implémentation
aurait écrasé celle qui était arrivée.

## Le défaut

`editedAudienceRooms` composait son audience avec `loadLiveAudience`, soit
`PARTICIPATION_VIVANTE` — actif, jamais banni. **Cette loi ne regarde pas
l'échéance d'un lien de partage** : `withoutExpiredShareLinks` ne vit que sur le
chemin `readers` de `translationReaders`, celui qui compose `admitted`.

Les DEUX branches de la même loi divergeaient donc, et **c'est la branche
NOMINALE qui était la plus permissive** :

```
A/ROOM   + lien échu : rooms=[conversation:…, user:u-hote, user:u-inscrit, user:p-tard]  excepts=[]
B/READERS+ lien échu : rooms=[conversation:…, user:u-hote]  excepts=[user:u-inscrit, user:p-tard]
```

Et le doc-comment du module affirmait « Élargir ne fuit pas : `readership`
exclut… ». **Vrai de `sealed` et de `blocked`, muet sur une troisième loi que le
fichier ne nommait pas.**

## La borne qui n'existait pas — le vrai contenu de ce lot

L'autre implémentation avait d'abord DOCUMENTÉ cet écart plutôt que de le
fermer, avec une borne qui avait l'apparence d'une mesure : « un INVITÉ, pendant
la fenêtre de relecture du lien (`GUEST_LINK_RECHECK_MS`, 5 min), le REST
révoquant sur-le-champ ». **Les trois termes sont faux** :

| le terme | la mesure |
|---|---|
| « un invité » | `link-admission.ts` pose `shareLinkId` sur `linkMemberFields`, qui porte `type: 'user'` — un **INSCRIT** entre par lien |
| « bornée à `GUEST_LINK_RECHECK_MS` » | `AuthHandler._authenticateJWTUser` appelle **`guestLinkWatch.dispose`** ; `schedule()` n'est appelé que par la porte ANONYME ⇒ **aucun minuteur**, la fenêtre est la SESSION ENTIÈRE |
| « le REST révoque » | `messageReadAccess.readingLawOf` rend `null` : il **REFUSE la requête**. Aucune ligne désactivée, aucune socket coupée, aucune room retirée |

Et la révocation de masse ne le rattrape pas : `shareLinkActiveGuestsWhere`
porte `type: 'anonymous'`, ce que `services/historyFloor.ts` écrit déjà noir sur
blanc.

> **Une dérogation ne vaut que ce que vaut sa borne, et une borne est une
> AFFIRMATION.** Celle-ci citait une constante réelle, une durée, un fichier qui
> existe — et aucun de ses trois termes n'avait été vérifié sur le chemin
> INSCRIT. Écrite, elle aurait autorisé POUR TOUJOURS ce qu'elle prétendait
> borner à cinq minutes.

Et le piège de MÉTHODE est plus précis que « je n'ai pas vérifié » : l'écart
avait été correctement identifié, puis **on a cherché une borne au lieu de
chercher le filtre**. La raison invoquée pour ne pas filtrer était un coût
supposé — et il est **nul** quand personne n'est entré par lien.

## Ce que l'élargissement avait changé, exactement

Avant #20824, ce lecteur ne recevait **rien** s'il avait quitté le fil pour la
liste : ni en direct (plus dans `conversation:<id>`), ni par la file
(`offlineParticipantQueue` le tient `reachableHere` puisqu'il est connecté). Le
delta est donc net, et il est atteignable : iOS (`MessageSocketManager`) et
Android (`ConversationRoomRegistry`) émettent `conversation:leave`.

Atténuation honnête, parce qu'elle borne la gravité sans l'annuler : la file
hors ligne portait déjà la même laxité pour un lecteur DÉCONNECTÉ, donc la
classe d'information n'est pas neuve. **Le net-neuf est le connecté-hors-room.**

## La réparation

`loadAdmittedAudience` — vivants moins liens échus, par la loi du dépôt
(`withoutExpiredShareLinks`), jamais une copie.

- **Coût nul dans le cas nominal** : la loi partagée rend ses participants tels
  quels dès que l'ensemble des `shareLinkId` est vide, sans ouvrir de requête.
- **Fail-closed par héritage** : une lecture de liens tombée écarte TOUT porteur
  de lien.
- **La paresse de #20824 n'est pas retournée** : un plan par lecteur ⇒ aucune
  lecture, ni de participants ni de liens. Témoin dédié.

### Le `select` est SÉPARÉ, et c'est le piège que ce lot a évité

`shareLinkId` est l'un des trois marqueurs par lesquels
`liveAudienceSharedBound.test.ts` reconnaît une lecture de LECTORAT d'une lecture
d'AUDIENCE — « qu'aucune lecture d'AUDIENCE ne demande ». L'ajouter à
`ROOM_TARGET_SELECT`, le geste naturel, aurait reclassé les lectures des QUATRE
familles d'ids sous un discriminant qui ne les visait pas, **sans qu'un seul
témoin rougisse**.

> **Élargir un `select` PARTAGÉ peut reclasser les lectures d'autrui chez un
> cliquet qui trie PAR PROJECTION.** Avant d'ajouter une colonne à un `select`
> partagé, chercher qui TRIE sur la forme de ce `select` — pas seulement qui le
> LIT.

## Preuve

| gate | verdict |
|---|---|
| `npx tsc -p tsconfig.json --noEmit` (sans pipe) | **0 erreur** |
| `editedAudienceRooms.expiredLink.test.ts` | 7 verts (neufs) |
| `src/socketio` | **209 suites / 3 250 témoins** |
| 22 cliquets, dont `liveAudienceSharedBound` et `file-size-budget` | verts |

**Le ROUGE est prouvé sur l'arbre de `dev` lui-même** : avant le correctif, les
3 témoins d'échéance tombent (l'inscrit, l'invité, le fail-closed) et les 4
autres passent — ils gardent la non-régression, le coût et la paresse, qui
doivent être vrais des deux côtés. C'est la forme juste : un témoin de RANG
s'écrit sur un rang autre que le premier.
