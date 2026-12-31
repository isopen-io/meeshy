# Chaque compte a ses codes de chats, et ne partage rien (2026-12-31, #20764)

**Le défaut.** Le code PIN principal, le code de chaque chat, les essais ratés, le code de recherche et la liste du Kernel étaient communs à tous les comptes du téléphone. Le second compte trouvait les chats communs verrouillés par le premier, et pouvait changer ou lever ses codes.

**Décision (porteur, 31/12/2026).** Chaque compte a son espace. La même loi qu'iOS.

- **Où** : mêmes clés, rangées sous l'identifiant du compte dans le même coffre (`SecureStore`, `account`). `EncryptedConversationLockStore` ne connaît qu'UN espace. `AccountConversationLockStore` désigne celui du compte ouvert à chaque appel, et ce qui se suit en direct change avec lui.
- **Personne de connecté, ou un invité** : lecture seule de tous les espaces (`EveryAccountLocks`). Un chat verrouillé par un seul compte reste fermé ; aucun code ne se pose, ne s'essaie ni ne se retire.
- **Un push** se juge avec les codes du compte à qui il va (`forAccount`) : bannière, boutons, réponse, préchargement, sonnerie. S'il ne le dit pas, tous les comptes comptent. Une bannière posée retient son compte, et seul un code de ce compte la retire.
- **Un code accepté** sous un compte n'ouvre rien sous un autre (`ConversationUnlockSessionStore`, `KernelConversations`).
- **`holdsCodes`** protège la sauvegarde des jetons (#26891). Il est vrai quand le compte ouvert ou un compte enregistré a un code, ou quand il reste des codes communs que quelqu'un attend. Les codes d'un compte retiré n'y comptent plus, ni des codes communs sans aucun héritier. Dans le doute (liste ou coffre illisible), il est vrai.
- **Ni une déconnexion ni un retrait n'efface un espace** (#26829) : le compte qui revient retrouve ses codes. Seul un compte SUPPRIMÉ perd le sien (`eraseAccount`, appelé par `SessionRefusalCenter` comme les autres effacements de ce compte) ; ce qui était encore commun est d'abord remis aux autres.

**Les codes communs d'avant** (`SharedLockCodes`, `SharedLockHeirs`, lancés par `SharedLockCodesInitializer`, hors du fil principal).

- **Les héritiers se comptent une fois**, puis se retiennent (préférence `meeshy_shared_lock_heirs`, effacée quand tout est remis). Ce sont : les comptes enregistrés, le compte ouvert à ce moment-là, ceux que nomme le Kernel d'avant, et les comptes retirés depuis dont le téléphone garde une trace.
- **Le comptage se fait avant toute connexion** : au démarrage, ou, si une session s'ouvre plus tôt, dans `AuthRepository`, avant l'écriture de ses jetons. Un compte arrivé ensuite ne lit et ne reçoit aucun code commun, même si la passation n'est pas finie. La liste des comptes peut alors changer : elle n'est plus relue.
- **Tant que la liste ne se lit pas, ou que les héritiers ne s'écrivent pas**, personne n'est compté et rien ne se partage. Le compte déjà ouvert lit encore les codes communs : mieux vaut un verrou de trop.
- **Un compte qui se connecte pendant ce temps** est retenu comme « arrivé après » (même préférence, `latecomers`), sauf si quelque chose dit qu'il était là : ce qui se lit encore de la liste, une trace, le Kernel, ou sa session déjà ouverte. Il ne lit aucun code commun et le comptage suivant l'exclut. Si rien ne le nomme, il est traité en inconnu : un ancien compte sans trace perd alors ses codes communs, plutôt que de les donner à un nouveau venu.
- **Les traces** (`DeviceAccountTraces`) : l'accueil déjà réglé (`onboarding.settled.<compte>`) et le registre des modes de chiffrement (`sealed.`, `clear.`, `reread.<compte>`), écrit dès que la liste des chats se charge. Ni une déconnexion ni un retrait ne les efface.
- **Aucun héritier** : les codes restent où ils sont, à personne. Le premier venu ne les reçoit pas.
- Chaque héritier reçoit une copie entière. Le chat rangé dans le Kernel ne l'est que chez qui l'avait rangé ; chez les autres il garde son code. Rangé sans nom, il va au compte ouvert au moment du comptage.
- Une clé commune s'efface seulement quand TOUS les héritiers ont la leur. D'ici là chacun la lit encore, donc rien ne s'ouvre. Une copie déjà là n'est jamais écrasée.
- Il n'y a pas de marque « fait » : une clé commune encore présente n'a été levée par personne, car lever un code sert d'abord les autres héritiers. Une reprise ne ressuscite donc rien.
- Un coffre qui ne se lit pas : rien ne bouge, on réessaie au compte suivant ou au lancement suivant.
- Un code abîmé reste posé chez chacun, sans qu'aucun code ne l'ouvre, comme avant. Il ne retient pas les autres.

**Rejeté.**

- *Tout donner au compte ouvert, ou au premier qui se connecte* : les chats de l'autre s'ouvriraient sans code.
- *Relire les comptes à chaque essai* (la première version) : un compte neuf héritait des codes d'un compte retiré, et une liste réécrite faisait perdre les siens à un compte absent.
- *Garder les codes communs et noter leur propriétaire* : c'était le Kernel (#20761). Le même chat ne pourrait pas avoir deux codes, et un essai raté chez l'un ferait attendre l'autre.
- *Un fichier de coffre par compte* : autant de clés à ouvrir au démarrage et de pannes à distinguer.

**Conséquences.** Le refus « un autre compte range ce chat » et `KeptAccountSessions` n'existent plus. « Déverrouiller tout », retirer le code PIN principal et quitter le Kernel ne touchent que le compte ouvert. Après la perte d'un coffre, chaque compte est prévenu une fois.

**Limites.**

- Un compte retiré sans laisser de trace (jamais connecté depuis que ces deux registres existent) revient sans code, sauf si le Kernel le nomme.
- Des codes sans héritier restent là pour toujours. Ils ferment les chats quand personne n'est connecté, sans retenir la sauvegarde des sessions.
- Une liste abîmée finit réécrite, au plus tard à la connexion suivante : au lancement d'après, les comptes qu'elle a perdus ne sont plus nommés que par leurs traces.
- Un compte supprimé pendant que le coffre refuse d'écrire peut recevoir une copie plus tard. Personne ne la lit : ce compte n'existe plus.
- Le coffre des codes perdu en entier, chaque compte en est prévenu une fois, même un compte jamais venu. Rien ne distingue sûrement ce dernier d'un ancien compte sans trace, à qui cacher la perte rouvrirait ses chats sans rien dire.
- Si le coffre a une entrée abîmée, il ne s'énumère plus : le code de chaque chat reste commun aux héritiers, en lecture, jusqu'à ce qu'on y touche. Un compte neuf n'en lit rien.

**Preuve.** `SharedLockCodesTest`, `SharedLockHeirsTest` (les vrais registres, un lancement après l'autre), `AccountConversationLockStoreTest`, `KnownAccountsTest`, `ConversationLockExitTest`, `KernelConversationsTest` (`:sdk-core`) ; `LockedConversationBannerTest`, `ProtectedBannerClearerTest`, `SharedLockCodesInitializerTest` (`:app`) ; `ConversationListLockCoordinatorTest` (`:feature:conversations`) ; `SecurityLockViewModelTest` (`:feature:settings`).
