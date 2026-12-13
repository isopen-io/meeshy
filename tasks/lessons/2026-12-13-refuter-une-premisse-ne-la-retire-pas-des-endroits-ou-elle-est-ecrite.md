## Réfuter une prémisse ne la retire pas des endroits où elle est ÉCRITE (2026-12-13, #23834, #23831)

**Mesuré le 2026-12-13** (#23834) : un message envoyé dans une conversation de
lien de partage n'atteignait pas un pair qui avait fermé le fil — ni en direct,
ni au rejeu.

### Le fait

`broadcastLinkMessage` émettait vers `ROOMS.conversation(id)` et rien d'autre,
sur cette justification écrite dans son doc-comment :

> « `AuthHandler` joins every conversation room at connection time, so a
> participant sitting on the list is still IN the room »

**#20989 avait mesuré cette phrase FAUSSE**, et sa réfutation était déjà dans le
dépôt, dans `reactionAudience.ts` : un client **quitte délibérément** cette room
en fermant le fil, et un départ délibéré ne pose **aucun** marqueur
d'injoignabilité — les seuls écrivains de `unreachableConversations` sont des
ÉCHECS de jonction. Cinq jumeaux de la famille avaient été corrigés sur cette
base. Le sixième portait encore la phrase.

Conséquence : les DEUX canaux manquaient le même pair — hors de la room pour
l'émission, `reachableHere` vrai dans `offlineParticipantQueue` donc `continue`
pour la file — et il n'y en a pas de troisième.

### Pourquoi le site ne ressemblait à rien

- Il compile, ses témoins passent, aucun journal ne se lève.
- **Son commentaire est plus long que la moyenne**, et le reste du paragraphe est
  JUSTE : il explique pourquoi l'absence d'un quatrième canal n'est pas un oubli.
  L'ensemble a donc l'air d'avoir été pesé.
- Un lecteur qui cherche « ce site est-il correct ? » y trouve une décision
  instruite.

### La question qui l'attrape

Ce n'est pas « ai-je corrigé les sites que je connais ? » — cette question-là
ramène les sites du symptôme. C'est :

> **« Qui ÉCRIT encore la phrase que je viens de mesurer fausse ? »**

Elle se répond par une recherche sur la PHRASE (ou sur son idée : « joins every
conversation room », « still in the room », « sitting on the list »), jamais sur
le symptôme — et elle se pose dans le lot qui fait la réfutation, pas des cycles
plus tard.

### Le symétrique, mesuré le même jour

Le cycle 293 (#23831) a trouvé l'inverse : une règle JUSTE, écrite au-dessus
d'une moitié d'un module, qui n'avait jamais traversé vers l'autre moitié —
`markMessagesAsReceived` portait « deux rejeux qui livrent des ensembles
différents sont deux travaux distincts » quand `markMessagesAsRead`, 275 lignes
plus haut dans le même fichier, ne portait rien.

> **Une prose de code est un état, et un état dérive.** Une règle juste ne se
> propage pas depuis son énoncé ; une règle fausse ne se retire pas depuis sa
> réfutation. Les deux demandent une recherche, et le remède durable est le même
> dans les deux cas : **faire composer la règle à UN seul endroit**, pour qu'il
> n'y ait plus de deuxième prose à tenir à jour.

Détail : `tasks/realtime-sync-audit-2026-12-13-cycle295-23834.md`,
`tasks/realtime-sync-audit-2026-12-13-cycle293-23831.md`.
