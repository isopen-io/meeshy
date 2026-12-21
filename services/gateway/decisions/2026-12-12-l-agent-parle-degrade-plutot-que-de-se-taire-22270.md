## L'agent parle dégradé plutôt que de se taire, et ses pertes se cumulent dans un ordre (2026-12-12, #22270)

**Date** : 2026-12-12 · **Statut** : en vigueur · **Famille** : #19956, #22270, #6192

### Contexte

Le pont `handleAgentResponse` (`socketio/agent-response-bridge.ts`) est le seul
producteur d'envoi du dépôt **sans rejeu** : ni outbox, ni `clientMessageId`, ni
file. Quand le pipeline refuse sa requête, la réponse de l'agent est perdue et
personne ne la redemande.

Deux champs de cette requête viennent d'une INFÉRENCE de l'agent, donc peuvent
être faux sans que rien ne soit cassé :

- `attachmentIds` — l'illustration de l'article, dont la liaison peut échouer
  (#19956) ;
- `replyToId` — la citation, que l'agent a produite comme un **NOM** en
  production le 2026-12-06 (« anike yasmine »), faisant lever le connecteur
  Mongo (`Malformed ObjectID`) puis perdre la réponse entière (#22270).

### Décision

**Une réponse d'agent refusée se rejoue en PERDANT un champ inféré à la fois,
plutôt que de se taire.** L'ordre est celui du moins coûteux d'abord — perdre
l'image avant de perdre le fil de la conversation — et les pertes **cumulent** :
un rejeu qui échoue encore n'a pas prouvé que ce qu'il venait de retirer était
innocent.

Sans texte (`response.content` vide), aucune dégradation n'est tentée : il ne
resterait rien à dire.

### Ce qui a été écarté, et pourquoi

- **Valider la forme de `replyToId` dans le pont.** Ce serait un SECOND
  mécanisme pour une seule propriété, et il ne couvrirait que l'identifiant
  MALFORMÉ : une citation supprimée, portée par une autre conversation, ou
  interdite (avis de capture, #9629) perdrait encore la réponse. Le rejeu couvre
  les quatre. *Un mécanisme redondant avec un mécanisme meilleur se retire*
  (#23409).
- **Rejouer sans borne, ou en boucle sur un délai.** Le nombre de dégradations
  EST la borne : au plus deux rejeux par réponse, et un envoi refusé n'écrit
  rien — le coût est en lectures.
- **Laisser la loi de citation accepter un identifiant malformé.** Elle refuse
  désormais proprement (`admitAttachmentReply`, même motif qu'une citation
  introuvable), ce qui change une exception en refus motivé pour les trois
  transports. Mais cela ne faisait pas parler l'agent : les deux moitiés sont
  nécessaires et aucune ne subsume l'autre.

### Conséquences

- Un seau de débit n'est pas en jeu : le pont appelle le SERVICE, pas le handler
  socket, donc aucun budget n'est consommé ni rendu (#20795 sans objet ici).
- Une réponse d'agent peut désormais arriver **sans sa citation** : le fil de la
  conversation perd le lien de réponse, l'agent garde la parole. C'est
  l'arbitrage explicite, et il est visible dans le journal (`rejeu sans
  citation`).
- Ajouter un champ inféré à la requête de l'agent demande de décider s'il entre
  dans la liste des dégradations. La liste est le seul endroit où cette question
  se pose.

### Preuve

`__tests__/unit/socketio/agent-response-bridge.test.ts` § « citation refusée
(#22270) » — quatre témoins, rouges d'abord : le rejeu sans citation, l'absence
de rejeu sur un envoi admis, l'ordre et le cumul des deux pertes, et le silence
quand il ne reste rien à perdre.
