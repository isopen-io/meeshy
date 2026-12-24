## L'épiage d'une conversation (👀) se montre tant qu'il dure, par des événements neufs et sans base (2026-12-24, #26256)

**Statut** : adoptée. Choix du porteur dans #26255.

**Contexte.** Regarder une conversation sans l'ouvrir (aperçu d'appui long, bannière tirée) ne se voyait pas des autres membres.

**Décision.**

- Des noms neufs, `peeking:start` / `peeking:stop` / `peeking:snapshot`, jamais un champ de `viewing:start` : une version livrée ignore un événement inconnu, mais afficherait « est dans la conversation » pour un champ qu'elle ne lit pas.
- L'audience est celle de `viewing:*`, par les mêmes fonctions (`conversationViewingAudience.ts`) et le même registre des Sangs (`BloodViewings`, à qui l'on passe les noms d'événements). Aucun seuil de taille de groupe : une émission, quelle que soit la taille.
- La portée dépasse celle de `viewing:*` : les clients mobiles sortent de la room en fermant un fil (`conversation:leave`), alors que 👀 se lit sur la liste. Leur socket passe dans `ROOMS.conversationClosed`, où partent aussi `peeking:start` et `peeking:stop`. On n'y entre que depuis la room de la conversation, donc membre ; la fin d'appartenance retire les deux (`conversationRooms.ts`). `leftConversations` et la file hors ligne ne changent pas, et les clients n'ont rien à modifier.
- Rien en base. Le client renouvelle toutes les 10 s ; la passerelle oublie une socket muette depuis 30 s, relaie au plus une fois par 15 s et par compte ; le client oublie après 45 s (`PEEKING_TIMING`).
- Tout se rejuge au relais (appartenance, blocages, réglages, conversation ouverte) : un changement prend effet en 20 s au plus, sans prévenir ce registre.
- « Est dans la conversation » l'emporte sur l'épiage, tous appareils du compte confondus. Quand la conversation se referme, un aperçu resté ouvert est rejugé aussitôt sur ce nœud, au battement suivant (10 s) depuis un autre.
- L'arrêt est FILTRÉ, à l'inverse de `viewing:stop` (#16752) : il ne part pas à ceux à qui l'épiage n'a pas été montré. L'exclusion est celle de la dernière annonce, moins les lecteurs à qui un instantané a nommé l'épieur depuis (blocage levé entre-temps). Un 👀 orphelin s'oublie en 45 s chez le client.
- Une annonce neuve atteint tous les membres connectés : un compte en a 10 par minute et par conversation (`CONVERSATION_PEEKING_ANNOUNCED`), sans que ses relais ni ses arrêts en dépensent. Au-delà, l'épiage se tait jusqu'au battement suivant.

**Coût connu, non mesuré.** Un épieur coûte une émission à tous les membres connectés au début, une à la fin, et une toutes les 20 s entre les deux, même si 👀 est déjà allumé. À mesurer sur staging dans le plus grand salon avant la promotion.

**Limites déclarées, latentes à une passerelle.** L'instantané de connexion ne nomme que les épieurs de ce nœud ; ceux d'un autre arrivent au relais suivant (même borne que #23692). Il ne nomme pas un compte qui a la conversation ouverte ailleurs, mais les pairs déjà connectés gardent son 👀 jusqu'au relais suivant, 20 s au plus : un client fait donc primer `viewing:*` quel que soit l'ordre d'arrivée, `peeking:snapshot` compris. Un fantôme qui a ouvert la conversation sur un autre nœud n'y est pas connu (#25217). Le pas de 15 s se compte par nœud.
