## 2026-12-30 : les verrous restent tant que l'appareil garde un compte (#20761)

> **Remplacée sur un point par [#26829](2026-12-30-aucune-deconnexion-ne-leve-les-codes-des-chats-26829.md)** : même la dernière déconnexion garde les codes. `ConversationLockExitRule`, l'effacement au retrait du dernier compte et la décision différée d'un trousseau muet n'existent plus. Le reste tient.

> **Remplacée sur un second point par [#20764](2026-12-31-chaque-compte-a-ses-codes-de-chats-20764.md)** : chaque compte a ses propres codes et sa propre liste. Un chat rangé ne retient donc plus que le compte qui l'a rangé, et `KernelShelfOwnership` n'existe plus.

### Contexte
Un compte gardé se rouvre sans mot de passe. Or toute sortie de session effaçait les verrous, le code PIN principal, les chats rangés dans le Kernel et le code de recherche. « Changer de compte », puis toucher le compte resté connecté, montrait donc tous les chats protégés, sans aucun code. Android avait le même défaut.

### Décision
- `ConversationLockExitRule` : les protections ne partent que lorsque l'appareil ne garde plus la session d'aucun compte. Quitter un compte gardé, ou en ajouter un second puis le déconnecter, n'efface rien.
- Le dernier compte gardé retiré depuis l'écran de connexion les efface aussi : le compte suivant n'hérite pas d'un code qu'il ne connaît pas.
- Une ouverture déjà accordée ne survit pas à la sortie : laissez-passer, fenêtre détachée et liste « Chats protégés » se referment (`.conversationLockSessionDidExit`).
- Un trousseau muet ne dit pas « aucun compte gardé » : rien ne s'efface, et la question se repose quand il répond, ou au lancement suivant si l'app est tuée avant.
- **Un chat rangé dans le Kernel retient les comptes qui l'ont rangé** (`KernelShelfOwnership`), et chacun n'en retire que son rangement. Tant qu'un autre compte le range, son code ne se retire pas non plus : ce compte le retrouverait ouvert. Seul compte un compte que l'appareil rouvre sans mot de passe ; retiré de l'appareil, il ne bloque plus rien. Un autre compte ne le libère pas en ouvrant son propre Kernel, même vide ; il le voit, s'il en est membre, comme un simple chat protégé, derrière son code. Le tenir pour rangé sous tous les comptes ouvrait en boucle un Kernel qui ne pouvait pas l'admettre. « Déverrouiller tout » ne sort rien d'aucun Kernel.
- Un écran ouvert sur un contenu protégé, liste ou fil, est couvert dans le sélecteur d'apps (`ProtectedContentCover`, #26800).
- Une photo, un vocal ou une feuille ouverts PAR-DESSUS un fil protégé n'y sont pas couverts : #26827.
- La même loi vaut sur Android.

### Alternative rejetée
Donner un propriétaire au coffre et l'effacer à la fin de sa session : avec deux comptes gardés, déconnecter le propriétaire levait les verrous de l'autre.

### Conséquences
- Déconnecter le DERNIER compte lève tous les codes, comme avant. Il faut alors se reconnecter pour relire les conversations.
- Le coffre reste celui de l'appareil. Tant qu'un compte est gardé, un autre compte ouvert y trouve le code PIN principal déjà posé, et ne peut pas en choisir un à lui. Ranger les verrous par compte est #20764.
