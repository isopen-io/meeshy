## 2026-12-24 : Regarder une conversation sans l'ouvrir se voit : 👀 en haut de son avatar, le temps du regard (#26257)

**Statut** : adoptée · **Issues** : #26255, #26257

### Contexte

L'aperçu d'appui long n'annonçait rien. La bannière tirée vers le bas annonçait
« est dans la conversation » : elle passe par `ConversationSocketHandler.activate`,
qui comptait tout écran ouvert comme une présence, regard compris.

### Décision

- **Un seul état à la fois.** Une conversation ouverte en regard émet `peeking:*`
  par `ConversationPeekReporter`, jamais `viewing:*`. Le premier acte de
  `PeekReadLaw` (message, pièce, réaction) ou une vraie ouverture envoie
  `peeking:stop` puis `viewing:start`. Faire défiler, écouter ou ouvrir une image
  ne change rien.
- **La conversation d'en dessous reste ouverte.** Un regard posé par-dessus ne la
  retire pas ; il fait seulement taire son activité.
- **Ce qu'on montre, pas ce qu'on monte.** L'aperçu iPhone épie tant que la carte
  montre les messages ; redevenue ligne ou pastille qu'on range, elle s'arrête. Une
  conversation sous code n'a rien à montrer : elle n'annonce rien.
- **La même intimité.** L'épiage suit « Présence dans la conversation » et le mode
  fantôme, avec la même exemption pour le fil d'un Sang.
- **La réception** vit à côté de `conversationViewers` (`PresenceManager.peekers`),
  en mémoire seule, avec une échéance de 45 s et moi exclu. « Est dans la
  conversation » l'emporte quel que soit l'ordre d'arrivée.
- **Une feuille par avatar.** Chaque avatar s'abonne à SA conversation par une
  source d'environnement (`conversationPeekSource`), comme pour l'écoute : une ligne
  se redessine seule, même derrière `.equatable()`. Le SDK ne sait pas qui épie.
- **VoiceOver** dit qui, ou combien, dans la valeur de la ligne ; 👀 est muet.

### Écarté

- Publier l'épiage par `PresenceRefreshSignal` : toute la liste se redessinerait.
- Un seuil pour les grands groupes : le porteur veut 👀 dans tous les groupes.
