## Une préférence de conversation revient au delta de son auteur, datée par sa propre ligne (#26643, #9638)

**Contexte.** Épingler, mettre en sourdine, archiver, ranger, renommer, effacer l'historique ou remettre à zéro n'écrivent que `UserConversationPreferences`. `Conversation.updatedAt` ne bouge pas, donc `GET /conversations?updatedSince=` et `GET /sync` n'en disaient rien : un appareil qui avait manqué la diffusion gardait l'ancien réglage jusqu'à sa relecture complète (15 min sur le web, 24 h sur iOS et Android). #9638 laissait deux voies ouvertes : rendre la ligne au delta, ou relire toute la liste à chaque reconnexion (WEB-11).

**Décision.** Le delta rend la ligne.
- `UserConversationPreferences.updatedAt` est l'horloge du geste : Prisma l'avance à chaque écriture, quel que soit l'écrivain. `services/conversations/preferenceMoves.ts` lit celles qui ont bougé depuis la borne du delta et les fond dans les horloges de la page. Rien de plus ne s'écrit, et les gestes faits avant ce lot comptent aussi.
- Une préférence DATE une ligne, elle ne la rend pas visible et ne change pas son rang : la visibilité d'une conversation silencieuse se lit toujours sur les seules horloges propres (`ownClock.ts`).
- L'`updatedAt` servi est le plus tardif des deux : le delta suivant ne relit pas la ligne.
- Chaque part de la liste ne compare que les horloges des cent conversations qu'elle nomme (#26456) : ranger deux cents conversations d'un geste n'allonge aucune requête de la liste.
- `/sync` part de l'origine à chaque première synchronisation : toutes les préférences jamais écrites datent alors une ligne. `routes/sync/changed-page.ts` lit ces conversations à part, chacune dans une seule requête, les clés d'abord, et ne lit entières que les lignes de la page. Mesuré sur un MongoDB 8.0, six cents conversations toutes réglées, en six pages : 0,5 s de processeur sur `Conversation`, comme avant ce lot ; les nommer aussi dans la lecture partagée en coûtait 1,5.
- Des préférences illisibles font échouer le delta. Servi sans elles, il avancerait la borne du client par-dessus un geste perdu.

**Écarté.**
- Avancer `OwnConversationClock` à chaque préférence : son existence révèle une conversation silencieuse, et fait lire chaque page de la liste en quatre ou cinq requêtes au lieu de deux, pour toute personne qui a épinglé une fois. Il aurait fallu l'écrire dans quatre sites, et 200 fois pour un seul glisser-déposer.
- Relire toute la liste à la reconnexion : des pages entières à chaque coupure, pour un fait qu'une ligne dit.
- Avancer `Conversation.updatedAt` : le geste d'une personne réveillerait le delta de tous les autres membres.

**Compatibilité.** Aucun champ, aucun statut, aucune forme ne change. Une application déjà installée reçoit une ligne de plus dans un delta, qu'elle sait déjà fusionner.

**Reste.** Un message lu sur un autre appareil n'avance encore aucune horloge que le delta lise.
