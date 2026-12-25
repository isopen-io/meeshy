## 2026-12-25 : Une personne partie d'une conversation signale ce qu'elle y a lu (#26373)

**Statut** : Accepté.

### Le problème

On quitte souvent une conversation parce qu'on y est harcelé. `POST /reports` demandait une participation active : la personne partie, retirée ou bannie ne pouvait plus rien signaler, au moment où elle en avait le plus besoin. Une communauté quittée, elle, se signalait déjà (#21973).

### La décision

1. **On signale ce qu'on A LU, pas ce qu'on peut lire maintenant.** `readingWindowOf` (`services/messaging/readingWindow.ts`) rend la fenêtre de lecture d'une personne dans une conversation. Un message s'y signale s'il a été écrit dedans. La conversation se signale dès que la fenêtre existe.
2. **La fenêtre s'ouvre au plancher d'historique**, la loi du fil (`loadHistoryFloor`), pas à l'arrivée : qui est entré sans lien relit tout, et signale tout ce qu'il a pu relire.
3. **Elle se ferme à la première fin** : départ, exclusion, conversation retirée de sa liste, échéance du lien d'entrée. Partie puis bannie, une personne n'a rien lu entre les deux.
4. **Une participation finie dont aucune date ne dit la fin n'ouvre rien.** Deviner une date rendrait signalable un message jamais lu.
5. **Tous les refus rendent le même 404** qu'un identifiant inconnu.
6. **Cette loi ne sert aucun contenu.** Lire un message passe toujours par `services/messaging/messageReadAccess.ts`, qui demande une participation vivante.

### Limite connue

Un invité entré par un lien ne signale que tant que son accès vit : retiré, banni, ou son lien échu, sa session n'est plus acceptée, donc rien ne dit plus qui il est.
