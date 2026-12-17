# Cycle 305 — un `typing:stop` émis derrière un `typing:start` ne retractait rien (#23990, #23991)

**Date** : 2026-12-15 · **Branche** : `claude/exciting-planck-0sw89w` ·
**Issues** : #23990 (le défaut), #23991 (le découpage qui lui fait la place) ·
**Lot précédent** : cycle 304 (#23983)

## D'où vient le lot

Il n'a pas été choisi dans une liste : il a été **trouvé** en balayant, après la
livraison du cycle 304, les handlers qui portent une paire de verbes et un état
partagé. La question posée était celle de #23880, généralisée — *« quel autre
couple démarrage/arrêt d'une même socket a une asymétrie de lectures ? »*.

La réponse est pire que l'originale : **six contre ZÉRO**.

| verbe | ce qu'il franchit avant de toucher `activeTypers` |
|---|---|
| `handleTypingStart` | `checkLimit` · `normalizeConversationId` · `resolveParticipant` · `isEndToEnd` · `shouldShowTypingIndicator` · `_resolveTypingIdentity` — **six `await`**, puis `_trackTyping` écrit |
| `handleTypingStop` | **aucune** — sa première instruction utile est la garde SYNCHRONE de #20987, qui lit cette même carte |

## Le défaut, MESURÉ et non déduit

L'issue a été ouverte sur une lecture de code, en le DISANT (« le défaut est
INSTRUIT, pas encore mesuré »). La première étape du lot a été le témoin rouge,
et il a confirmé exactement ce qui était annoncé : **la room ne reçoit que
`typing:start`.** L'arrêt lit la carte avant que le démarrage y écrive, sort sur
la garde synchrone, et ne retracte rien.

La pastille « écrit… » reste donc allumée chez les pairs jusqu'au minuteur de
sécurité RÉCEPTEUR des clients, 15 s plus tard — et c'est mot pour mot le
symptôme que l'émetteur web a été écrit pour éviter
(`apps/web/src/lib/view/use-typing-emitter.ts`) : *« jamais un frappeur fantôme
qui ne s'éteint qu'au minuteur de sécurité RÉCEPTEUR de l'autre bout, 15 s plus
tard »*. **Le client fait ce qu'il faut ; c'est le serveur qui perdait l'arrêt.**

Et le couple dos à dos n'est pas un cas limite : le handler le dit lui-même, à
l'endroit exact où il rouvre la fenêtre d'étranglement — *« start→stop→start is
the common "send a message then immediately type the next" flow, and
leave→re-enter→type is its equivalent across a conversation switch »*. Le client
n'émet `typing:start` qu'UNE fois par salve (`emitting.current`), donc rien
n'amortit l'inversion.

## Le découpage qu'il a fallu faire d'abord (#23991)

`StatusHandler.ts` était à **996 lignes** pour un plafond DUR de 1000, **sans
entrée dans `DETTE_HERITEE`** : quatre lignes de marge, et le correctif en
demande huit. La règle du dépôt ne laisse pas le choix — *« on extrait d'abord,
on ajoute ensuite »*.

`typingAnnounceThrottle.ts` ne répond qu'à une question : « faut-il ANNONCER
cette frappe, ou la fenêtre en cours la coalesce-t-elle ? ». **996 → 979.**

**Une prémisse de l'issue — la mienne, écrite quarante minutes plus tôt — est
mesurée FAUSSE.** #23991 annonçait la minuterie de ménage déménagée avec
l'étranglement. Elle sert AUSSI le cache d'identité : la déplacer ferait de
l'étranglement le propriétaire de l'éviction d'un cache dont il ne sait rien.
Elle reste donc chez le handler, d'où 979 lignes et non les ≤ 960 annoncés —
21 lignes de marge au lieu de 4, ce dont le correctif a besoin, mais pas la
cible écrite.

> **La prémisse d'une issue est une affirmation comme les autres, y compris
> quand on vient de l'écrire soi-même.** L'avoir rédigée ne la vérifie pas ; la
> relire contre le code, si.

## Ce que la clé de l'étranglement a appris aux témoins

Le quatrième témoin du cycle 303 — « deux sockets ne s'attendent pas » — ne
s'écrit PAS sur ce handler dans sa forme naïve, et c'est mesuré : l'étranglement
est keyé `(compte, conversation)`, si bien que de deux sockets du MÊME compte
frappant le MÊME fil, **une seule émet**, et laquelle dépend de l'ordre des
microtasks. Un témoin posé là rend un tableau VIDE pour l'une des deux, sans que
la file y soit pour rien.

La forme juste prend **deux fils distincts** et parque la première socket sur sa
normalisation. Ici la chorégraphie du harnais est légitime, et la distinction
avec celle que le cycle 303 condamne vaut d'être écrite : **elle crée la
CONTENTION, elle ne rétablit pas l'ordre que le code doit garantir.** Prouvé :
sous une clé GLOBALE, ce témoin-là — et lui seul — tombe.

C'est la raison pour laquelle le fait vit dans l'en-tête de
`typingAnnounceThrottle.ts` : la clé d'un étranglement décide de ce qu'un témoin
peut OBSERVER, donc elle appartient à la documentation de l'unité, pas aux
commentaires du témoin qui s'y est cassé les dents.

## L'erreur de méthode du cycle, et c'est la leçon

Le relevé des émissions comptait **chaque événement deux fois**. `makeSocket`
rend le MÊME objet à chaque `socket.to(...)` — un `mockReturnValue`, pas un
`mockImplementation` — donc compter par RÉSULTAT d'appel multiplie chaque
émission par le nombre d'appels à `to()`.

Ce qui compte n'est pas l'erreur, c'est **lequel des deux témoins l'a vue** :

| témoin | verdict sous le double comptage |
|---|---|
| « un `typing:stop` est-il parti ? » (`toContain`) | **VERT** — un doublon ne change rien à une appartenance |
| « dans quel ORDRE ? » (`toEqual([start, stop])`) | ROUGE, en nommant les deux entrées en trop |

> **Un témoin d'APPARTENANCE est aveugle au comptage de son propre
> instrument.** Les deux portent sur la même observation ; seul celui qui
> l'ordonne vérifie que l'instrument sait compter. Devant un relevé qui
> AGRÈGE — un helper qui parcourt des `mock.results`, des appels, des lignes —
> se demander *ce qui, dans mes assertions, tomberait si l'agrégat comptait
> double* ; si la réponse est « rien », l'instrument n'est pas sous témoin.

## Preuve

| gate | résultat |
|---|---|
| témoins #23990 sur `dev` NU | **2 rouges / 2** (la suite en comptait alors deux) — la room ne reçoit que `typing:start` |
| témoins #23990 avec le correctif | **4 verts** |
| mutation « pas de file du tout » (le code de `dev`) | **2 rouges** |
| mutation « l'ARRÊT seul est enfilé » | **2 rouges** |
| mutation « on entre dans la file APRÈS un `await` » | **2 rouges** — la propriété mécanique est gardée |
| mutation « la clé est GLOBALE au lieu de la socket » | **1 rouge**, et c'est le témoin des deux sockets |
| suite neuve `typingAnnounceThrottle-23991` | **9 verts** |
| suites `StatusHandler\|typing\|serial-queue\|presence\|file-size-budget` | **43/43 suites, 512/512 témoins verts** |
| `gateway-file-size-budget` | vert, **sans nouvelle entrée dans `DETTE_HERITEE`** |
| `tsc --noEmit` passerelle | vert |

`StatusHandler.ts` : 996 → 979 (extraction) → **990** (correctif). Dix lignes de
marge ; la prochaine addition devra découper à son tour, et le candidat est le
cache d'identité (`identityCache`, `invalidateIdentityCache`,
`_resolveTypingIdentity`), qui est la responsabilité cohérente suivante.

## Dimensions (treize)

| dimension | état |
|---|---|
| **Fluidité** (4) · **Expérience utilisateur** (8) | mûres — la pastille d'un frappeur qui s'est arrêté s'éteint quand il le demande, et non quinze secondes plus tard |
| **Maintenabilité** (11) | mûre — une responsabilité de plus sort en unité, et la clé de chacune est tenue par le module qui la décide |
| **Complétude** (13) | **partielle** — le site jumeau `NowPlayingHandler` est relevé, LATENT (aucun client n'émet ses deux verbes) et consigné sur #23990 ; le découpage suivant de `StatusHandler` n'a pas encore d'issue |
| **Performance** (2) | sans objet mesuré — la file sérialise les verbes d'UNE socket, déjà étranglés à une annonce par 2 s |
| les huit autres | sans objet — aucune surface, aucune route, aucune donnée, aucun contrat de fil changé |
