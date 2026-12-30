# Une réinstallation redemande la connexion si le téléphone portait des codes de chats (#26891)

**Date** : 2026-12-30. **Décision du porteur** : oui sur Android, « et sur iPhone aussi ».

## Le constat

Android efface les codes avec l'app, mais Block Store rendait la session des comptes gardés (#14058, #14079). Réinstaller l'app rendait donc le compte ouvert, et les chats sans leurs codes.

## La règle

- Le téléphone portait un code (PIN principal, code d'un chat ou code de « Chats protégés ») : après une réinstallation, chaque compte gardé redemande sa connexion.
- Il n'en portait aucun : la session revient seule, comme avant.
- Une mise à jour ne déconnecte jamais personne.

## Comment

- L'app neuve ne peut pas savoir ce que l'ancienne portait. La règle s'applique donc avant : tant que l'appareil porte un code (`ConversationLockStore.holdsCodes`), aucune session ne se sauvegarde hors de l'app, et ce qui l'était s'efface.
- `KeepSignedInConsent` le refuse pour le compte ouvert, `KeptAccountsBackup.sync` pour les autres. `KeptAccountsBackupInitializer` suit les codes : le premier posé vide les deux sauvegardes, le dernier retiré les refait (`TokenStore.reviewBackup`).
- Un code illisible compte comme posé.
- Une mise à jour garde la session locale et efface, à son premier lancement, ce que la version précédente avait sauvegardé.

## Limite

Désinstaller une version antérieure sans avoir jamais lancé celle-ci garde l'ancienne sauvegarde : la session revient cette fois-là.
