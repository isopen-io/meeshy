## 2026-12-29 : App ouverte, une conversation protégée ne s'annonce jamais, et toute notification touchée mène au fil (#26802)

**Statut** : adoptée (iOS, Android ; le web n'a pas de verrou local, #26057) · **Issue** : #26802 (directive porteur) · **Remplace** : le toast de #12642, qui gardait un libellé neutre

### Décision

- **App ouverte, les conversations s'annoncent, sauf les protégées.** Un groupe comme une conversation directe montrent leur bannière. Une conversation à code, ou rangée dans le Kernel, n'en montre aucune, directe ou de groupe, quel que soit le type (message, réponse, mention, réaction, membre).
- **Le silence couvre les trois porteurs** : la bannière de l'app (`NotificationToastManager.conversationIsProtected`), celle du système quand la connexion temps réel est tombée (`NotificationPresentationResolver`), et la pastille « X écrit » (`TypingEntriesSource`). Android : `NotificationToastPolicy`, `PushDeliveryGate`, `SyncPillTypingSource.isProtected`.
- **Taire n'est pas perdre** : la cloche et le compteur gardent la notification. App fermée ou en arrière-plan, la bannière scellée (« Conversation verrouillée ») continue d'arriver.
- **Un verrou illisible se lit comme posé** (`mayBeLocked`, `sealsContentOf`) : au démarrage, on préfère une bannière manquante à un secret montré.
- **Un appel qui sonne n'est pas visé.** C'est sa sonnerie, pas une annonce.
- **Toucher une notification ouvre le fil de messages, toujours.** À code : la feuille du code, puis le fil. Rangée dans le Kernel : le Kernel s'ouvre derrière son code, remet aussitôt le chat demandé et se referme ; on ne passe pas par la liste des chats rangés. Le message visé, la réponse à une story ou la caméra demandée arrivent avec le fil.
- **Le code se demande une fois l'écran libéré** : posé sur une feuille qui se ferme, il partait avec elle. Une notification touchée depuis l'écran verrouillé attend la fenêtre au plus deux secondes.
- **Une autre demande referme le code en cours** : la feuille du code d'une conversation ne reste pas devant celle qu'on vient de demander, et son code n'ouvre plus rien. La même conversation redemandée garde sa feuille.
- **Un Kernel en panne le dit et offre de réessayer** ; un Kernel effacé, jamais créé ou absent du serveur libère le chat, qui redemande son propre code.
- **Refermé sans code, rien ne s'ouvre et rien ne reste armé** pour la conversation suivante.

### Écarté

- Une bannière sans nom ni texte (« Conversation verrouillée ») app ouverte : elle dit encore qu'une conversation protégée existe et vient de recevoir un message.
- Ouvrir le fil d'un chat du Kernel derrière son ancien code : rangé, il ne s'ouvre que par le code du Kernel.
