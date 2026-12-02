## Une issue est une AFFIRMATION, et refaire sa mesure trouve le défaut d'à côté

**Date** : 2026-11-30 · **Lot** : #21033 · **Journal** : `tasks/realtime-sync-audit-2026-11-30-21033.md`

Le dépôt dit déjà qu'un compte, un tri, une portée, un suivi hérité et un
commentaire sont des affirmations qui se mesurent. Il manquait le cas le plus
coûteux, parce que c'est celui qu'on ouvre pour SAVOIR quoi faire : **le corps
d'une issue.**

#21033 portait trois mesures — une fonction « sans aucun appelant », un plafond
« annoncé et non branché », un débit « introuvable sous aucune forme ». Les trois
étaient fausses : la fonction avait trois appelants (en `preHandler`), le plafond
était appliqué ailleurs et autrement (par troncature, au point de convergence des
deux sources), le débit existait avec son propre fichier de témoins et un bug
déjà corrigé (#17073). Suivre l'issue aurait fait retirer du code vivant et
réimplémenter une garde existante.

> **Une issue est l'état de l'arbre à la DATE où quelqu'un l'a regardé, vu depuis
> l'ANGLE de ce qu'il cherchait.** Celle-ci cherchait une mitigation de volume ;
> elle a donc cherché les plafonds par leur NOM, pas par leur effet, et n'a vu ni
> le câblage en `preHandler` (qui ne nomme pas la fonction gardée) ni la
> troncature (qui ne s'appelle pas un plafond).

Et la première affirmation ne vient pas d'une inattention : elle se trace sur
trois documents. Le journal du cycle 112 (2026-08-23) a mesuré « aucun appelant »,
et **c'était vrai à cette date** ; le journal du 2026-11-29 l'a recopiée sans
mesure fraîche ; l'issue l'a recopiée de lui. Trois mois, deux recopies, et une
mesure juste devenue un fait faux — sans qu'aucun des trois auteurs ne se trompe
sur ce qu'il écrivait.

Et le profit n'est pas seulement d'éviter l'erreur. **Refaire la mesure est ce
qui a trouvé le vrai défaut**, à un cran de l'endroit indiqué : les deux sites
qui citaient le plafond ne gardaient pas la même règle — l'un comptait des
PERSONNES et tronquait, l'autre comptait des `@mot` du TEXTE et refusait l'envoi,
si bien que cinquante-et-une adresses e-mail dans un message rendaient « Trop de
mentions (51/50) » sur REST pendant que le même contenu passait par le socket.

La question à poser devant une issue qui dit « X est absent » ou « Y n'a pas
d'appelant » :

1. **refaire le `grep`, et l'élargir d'un cran** — un câblage par `preHandler`,
   par hook, par table de dépendances ou par renommage ne contient pas le nom
   qu'on cherche. Ici `consumeMentionBudget` était l'ancien
   `shouldCreateMentionNotification` : chercher le nom de l'annonce ne le
   rendait pas ;
2. **chercher la règle par son EFFET, pas par son nom** — « qui tronque ? », « qui
   refuse ? », « qui écrit l'horodatage ? » ;
3. **et quand deux sites citent le même plafond, ne pas conclure qu'ils gardent
   la même règle** : comparer l'unité, le verdict et le périmètre. C'est dans
   l'écart entre deux gardes d'apparence redondante que vit le défaut — l'une est
   la loi, l'autre une opinion plus ancienne qui a l'air de la confirmer.
