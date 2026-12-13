# Cycle 277 — une citation malformée est refusée proprement, et la réponse de l'agent part quand même (#22270)

## Le défaut, MESURÉ en production

Le 2026-12-06, `meeshy-gateway` a journalisé deux fois :

```
MessagingService Error handling message … Malformed ObjectID … "anike yasmine"
```

et l'expéditeur a reçu « Erreur interne lors de l'envoi du message ». L'expéditeur
était l'**agent**, qui avait produit un `replyToId` égal à un NOM ; sa réponse
est perdue. Aucun document `Message` ne porte d'ObjectId malformé en base (0,
lecture `reader`) : la valeur venait de l'ENTRÉE.

## Deux moitiés, et aucune ne subsume l'autre

### A. La loi refuse la FORME avant de lire

`admitAttachmentReply` passait `replyToId` à `findUnique` sans vérifier la forme.
**Sa JUMELLE le faisait déjà** : `admitStoryReply` (#7882), qui se décrit
elle-même comme « la jumelle exacte de #6601 », porte
`if (!isValidMongoId(storyReplyToId)) return { ok: false, reason: STORY_NOT_FOUND }`
depuis sa création. L'asymétrie était dans ce sens-là — **la copie portait la
garde, la loi non.**

> La question « cette entité a-t-elle une jumelle ? » se pose aussi dans
> l'AUTRE sens : non pas « ma correction doit-elle être portée ailleurs ? »
> mais **« ce que je corrige existe-t-il déjà, correct, à côté ? »**. Ici la
> réponse était oui, à vingt lignes, et elle donnait le motif de refus exact.

Et la garde manquait **DEUX fois dans la même fonction** : `attachmentId`, lu
quarante lignes plus bas, était tout aussi nu. Les deux refusent désormais avec
le motif, MOT POUR MOT, de leur cas « introuvable » respectif — une forme
illisible et une ligne absente ne se distinguent pas pour l'appelant, et aucune
des deux ne doit servir d'oracle d'existence.

### B. L'agent parle dégradé plutôt que de se taire

La moitié A change une exception en refus motivé. **Elle ne fait pas parler
l'agent** : la réponse était encore perdue. Le pont de l'agent est le seul
producteur d'envoi du dépôt sans rejeu (ni outbox, ni `clientMessageId`, ni
file), et il portait DÉJÀ la décision pour l'illustration (#19956) : « l'agent
parle, dégradé, plutôt que de se taire ».

La même décision s'applique au second champ INFÉRÉ. Le mécanisme est une liste
ordonnée de dégradations — image d'abord, citation ensuite — dont les pertes
CUMULENT : un rejeu qui échoue encore n'a pas prouvé que ce qu'il venait de
retirer était innocent.

**Un seul mécanisme, pas deux** : valider la forme dans le pont ne couvrirait
que l'identifiant malformé, pendant qu'une citation supprimée, d'une autre
conversation, ou interdite (avis de capture, #9629) perdrait encore la réponse.
Le rejeu couvre les quatre. *Un mécanisme redondant avec un mécanisme meilleur
se retire* (#23409).

Décision : `services/gateway/decisions/2026-12-12-l-agent-parle-degrade-plutot-que-de-se-taire-22270.md`.

## Où la garde manquait, transport par transport — mesuré

| transport | ce qui validait la forme AVANT ce lot |
|---|---|
| socket (`message:send`, `message:send-with-attachments`) | **oui** — `socket-event-schemas.ts`, `replyToId: mongoId.optional()` |
| REST (`POST /conversations/:id/messages`) | **non** — le schéma déclare `{ type: 'string' }` sans motif |
| pont de l'agent (ZMQ `agent:response`) | **non** — rien ; c'est lui qui a produit la valeur mesurée |

La loi est donc le seul endroit où la garde couvre les trois, et c'est là
qu'elle est posée.

## Témoins

- `services/messaging/__tests__/attachmentReplyMalformedId.test.ts` (7) —
  **rouges d'abord** (2/4 sur la loi), avec un double qui JETTE comme Prisma :
  un double qui rendrait `null` ferait passer ces témoins au vert SANS la
  garde, puisqu'il répondrait « introuvable » là où la base refuse. Plus trois
  témoins de ROUTAGE qui disent ce qu'ils ne prouvent pas.
- `__tests__/unit/socketio/agent-response-bridge.test.ts` § citation refusée
  (4, rouges d'abord) — le rejeu, l'absence de rejeu sur un envoi admis, l'ordre
  et le cumul des deux pertes, et le silence quand il ne reste rien à perdre.

## Gates

- `npx tsc --noEmit` (passerelle) : 0.
- 29 suites messagerie / envoi : 370 verts.
- Le jeu nommé cliquets / balayages / gardes / budgets, et les suites du domaine
  messagerie et agent : voir le commentaire de clôture de l'issue.
