## L'épiage d'une conversation (👀) se montre tant qu'il dure, par des événements neufs et sans base (2026-12-24, #26256)

**Statut** : adoptée. Choix du porteur dans #26255.

**Contexte.** Regarder une conversation sans l'ouvrir (aperçu d'appui long, bannière tirée) ne se voyait pas des autres membres.

**Décision.**

- Des noms neufs, `peeking:start` / `peeking:stop` / `peeking:snapshot`, jamais un champ de `viewing:start` : une version livrée ignore un événement inconnu, mais afficherait « est dans la conversation » pour un champ qu'elle ne lit pas.
- L'audience est celle de `viewing:*`, par les mêmes fonctions (`conversationViewingAudience.ts`) et le même registre des Sangs (`BloodViewings`, à qui l'on passe les noms d'événements). Aucun seuil de taille de groupe : une émission dans la room, quelle que soit la taille.
- Rien en base. Le client renouvelle toutes les 10 s ; la passerelle oublie une socket muette depuis 30 s, relaie au plus une fois par 15 s et par compte ; le client oublie après 45 s (`PEEKING_TIMING`).
- Tout se rejuge au relais (appartenance, blocages, réglages, conversation ouverte) : un changement prend effet en 20 s au plus, sans prévenir ce registre.
- « Est dans la conversation » l'emporte sur l'épiage, tous appareils du compte confondus.
- L'arrêt est FILTRÉ par l'exclusion de la dernière annonce, à l'inverse de `viewing:stop` (#16752) : l'exclusion est tenue par compte, donc exacte, et un 👀 orphelin s'oublie en 45 s chez le client.

**Limites déclarées, latentes à une passerelle.** L'instantané de connexion ne nomme que les épieurs de ce nœud ; ceux d'un autre arrivent au relais suivant (même borne que #23692). Un fantôme qui a ouvert la conversation sur un autre nœud n'y est pas connu (#25217). Le pas de 15 s se compte par nœud.
