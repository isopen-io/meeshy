## Un dispatcher orphelin est ARMÉ par ce que son payload ne porte PAS

*2026-12-19 — #24930, après #24817 et le balayage de #24895.*

**Le fait**

Trois genres d'outbox ont été trouvés sans enfileur de production (#24930,
#24931, #24932). Le premier réflexe devant un tel genre est juste — « le geste
est perdu hors ligne, il faut l'enfiler » — et il est **incomplet** : un genre
orphelin n'a jamais été exercé que par des témoins qui FABRIQUENT sa ligne, donc
son payload n'a jamais eu à être suffisant pour la route qu'il vise.

`DeleteCommentPayload` ne portait que `clientMutationId` et `commentId`, et
`dispatchDeleteComment` envoyait `body: nil`. Les trois sites de production
passent tous un `reason`, et la passerelle lit DEUX gestes sur cette route :
l'auteur qui retire son propre commentaire (pas de corps) et le tiers admis à
modérer, qui DOIT joindre son motif — sinon `400 MODERATION_REASON_REQUIRED`.

Enfiler le genre tel quel aurait donc échangé **un geste perdu tout de suite
contre un geste perdu plus tard** : un refus terminal, donc une ligne épuisée,
un commentaire retiré sous les yeux du modérateur et jamais retiré en base, sans
audit (`recordContentRemoval`) ni avis à l'auteur (`notifyContentRemoved`).

C'est exactement ce que #24817 avait mesuré sur la réaction d'un commentaire,
sous une autre forme : là, le payload sans emoji faisait écrire un cœur à la
place d'un 🤣, et retirer la réaction la plus RÉCENTE au lieu de celle touchée.

**La règle**

> **Avant d'enfiler un genre orphelin, poser la question à l'envers du
> dispatcher : non pas « ce dispatcher est-il juste ? », mais « que REFUSE le
> serveur à ce que ce payload ne porte pas ? »** — et elle se répond en ouvrant
> le handler de la route, pas en relisant le dispatcher.

Le discriminant pratique : **comparer la signature que les sites de production
appellent à ce que le payload transporte.** Un argument présent chez les trois
appelants et absent de la charge durable est un champ qui ne survivra pas au
disque. Ici, `reason`.

**Pourquoi l'angle mort est structurel**

Un dispatcher orphelin compile, et il a souvent des témoins — mais ceux-ci
construisent son `OutboxRecord` à la main, donc ils prouvent que le dispatcher
sait lire SA PROPRE charge, jamais qu'une charge produite par un geste réel
serait suffisante. **La boucle n'a jamais été fermée de bout en bout, et c'est
précisément ce qu'« orphelin » signifie.**

Corollaire de sévérité, à dire parce qu'il change la priorité : le défaut
d'arrivée est PIRE que celui de départ. Un geste perdu hors ligne laisse
l'utilisateur devant son échec — l'optimiste est rendu, le message d'erreur
s'affiche, il réessaiera. Un geste enfilé puis refusé réussit à l'écran et
échoue en base, **sans que personne ne l'apprenne jamais**.
