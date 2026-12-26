## L'agent parle sous son seul compte et ne lit que son tête-à-tête (#24282, #24283, #24284)

**Contexte.** L'ancien agent avait écrit 52 messages en 30 jours sous l'identité de 16 vrais membres. Le porteur l'a fait couper le 2026-12-17 et a demandé un agent unique, à qui chacun peut écrire et que chacun règle. Conception : `docs/superpowers/specs/2026-12-17-agent-meeshy-conception.md`.

**Décision.**
- **Un compte, un auteur.** `meeshy_ia`, rôle `AGENT`, semé au démarrage, sans mot de passe ni adresse vérifiable. Un compte de personne qui porterait déjà ce pseudo n'est jamais adopté : l'agent reste alors indisponible. Les ponts `agent:response` et `agent:reaction` refusent tout autre auteur, donc l'imitation reste impossible même si l'ancien service était rallumé.
- **Le tête-à-tête naît à l'activation**, pas à l'inscription. La conception proposait de le créer pour tous : c'était une conversation vide dans chaque liste, pour des personnes qui n'ont rien accepté. L'agent n'entre dans aucun groupe, salon, appel, communauté, liste d'amis ni audience.
- **Rien ne part sans accord.** L'accord `ai-agent` ne s'écrit que par `PUT /me/agent`. Il est relu avant chaque essai et avant de publier la réponse. Seuls les messages écrits après l'accord partent. Le retrait marche toujours, même agent coupé, et il arrête l'appel en cours chez le fournisseur.
- **L'accord nomme le fournisseur.** La version gardée est `<politique>:<fournisseur>` (`packages/shared/utils/agent-consent.ts`, loi unique). Si l'administration change de fournisseur, ou si la politique change, l'accord ne vaut plus et l'écran le redemande. Pendant une panne, le fournisseur est inconnu : l'écran garde l'accord affiché, et rien ne part. La passerelle envoie au service le fournisseur accepté ; il refuse (409) s'il en emploie un autre.
- **Les identités sont masquées par la passerelle** avant l'envoi et remises après. Une lecture qui échoue arrête tout. Un nom inconnu tapé dans une phrase peut échapper au masquage : c'est de la pseudonymisation, pas de l'anonymisation. Un message d'une autre conversation que la personne TRANSFÈRE à l'agent est un message qu'elle lui écrit : il part, masqué comme le reste.
- **Un seul fournisseur, jamais de secours** : basculer enverrait le texte à un sous-traitant que la personne n'a pas accepté. Son ADRESSE compte autant que son nom : si l'administration ou une variable d'environnement dirige le client ailleurs que chez lui, l'assistant se ferme (`services/agent/src/assistant/destination.ts`, qui lit l'adresse sur le client réel).
- **Le quota se compte deux fois**, dans Redis et dans le processus, et le plus haut décide : un Redis muet ne rend pas le quota infini. Une question sans réponse est rendue à son jour, dix fois par jour au plus : chaque essai peut coûter.
- **« Oublier notre échange » supprime**, il ne masque pas : la conversation quitte d'abord tous les appareils, la réponse en route s'arrête, puis messages, pièces, notifications, traductions en cache et copies en file s'effacent. Un effacement interrompu par une panne se reprend toutes les dix minutes (`resumeForgottenExchanges`), sans dépendre de `OBSOLETE_CONVERSATION_PURGE_ENABLED` : ce n'est pas une purge décidée par nous mais la fin d'un geste de la personne, limité aux têtes-à-têtes avec l'agent qui portent la marque de ce geste.
  - La marque (`purgeAfter` à l'époque zéro) s'écrit dans la MÊME transaction que la fermeture : aucune panne ne laisse un échange fermé et jamais effacé.
  - Un compte d'agent désactivé n'empêche ni « Oublier » ni sa reprise. Un compte introuvable fait échouer le geste : on ne dit jamais « effacé » de ce qu'on n'a pas trouvé.
  - Un message admis avant la fermeture et écrit après la purge réarme la purge (`immediatePurge.ts`). Cela vaut pour toute conversation obsolète, et les sondages partent désormais avec leur message.
- **L'agent n'arrête jamais un envoi.** Il répond après l'écriture du message, sans être attendu. Toute panne donne une phrase courte dans la conversation, ou le silence si l'agent n'est pas ouvert.

**Limite connue.** L'arrêt d'une réponse en cours n'agit que dans la passerelle qui l'a lancée. Avec plusieurs passerelles, l'appel chez le fournisseur pourrait donc finir après une coupure ; sa réponse ne serait pas publiée, l'accord étant relu juste avant. Il n'y a qu'une passerelle aujourd'hui.

**Écarté.**
- *Réutiliser `AgentGlobalConfig.enabled`* : il commande l'ancien agent, qui doit rester coupé. L'assistant a son interrupteur, `assistantEnabled`, éteint par défaut.
- *Laisser le service agent lire la base* : toutes les règles d'accès y seraient à recopier.
- *Un accord par `/me/consents`* : l'activation doit accorder ET ouvrir la conversation ; deux portes auraient laissé des états intermédiaires. `GET /me/consents` montre l'accord sans pouvoir l'écrire.

**Compatibilité.** Champs ajoutés, tous facultatifs ; aucune migration. Un ancien client voit une conversation directe ordinaire et un texte compréhensible, sans l'étiquette « Généré par IA ». Les anciens messages générés portent l'étiquette à la lecture, sans écriture en base.

**Reste.** Questions sur ses propres données (#24285), boutons (#24286), animation de World et Meeshy Global, retrait du code d'imitation, textes légaux et contrat du fournisseur (#9925).
