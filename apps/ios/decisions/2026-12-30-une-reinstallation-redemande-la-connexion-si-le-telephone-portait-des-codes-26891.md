## Une réinstallation redemande la connexion si le téléphone portait des codes de chats (#26891)

**Date** : 2026-12-30. **Décision du porteur** : oui sur Android, « et sur iPhone aussi ».

### Le constat

Le trousseau de l'iPhone survit à la désinstallation. Réinstaller l'app rouvrait donc la session, téléphone en main, sans rien demander.

### La règle

- Le téléphone portait un code (PIN principal, code d'un chat ou code de « Chats protégés ») : après une réinstallation, chaque compte gardé redemande sa connexion.
- Il n'en portait aucun : la session revient seule, comme avant.
- Une mise à jour ne déconnecte jamais personne.

### Comment

- `ReinstalledSessionGate.noteLaunch` regarde, à l'entrée du processus et avant toute écriture, si le fichier des préférences de l'app existe. Il naît au premier lancement et part avec l'app : absent, l'installation est neuve. Sa présence suffit, lisible ou non, pour reconnaître une mise à jour, quelle que soit la version d'avant.
- `settle` tranche juste après, avant la première lecture d'un jeton : un réveil en arrière-plan ne monte aucune fenêtre. Il est rejoué au premier écran. `StoredSessions.close` retire les jetons de tous les comptes, qui restent dans la liste. Les codes restent au trousseau et continuent de protéger les chats après la reconnexion.
- Un lancement interrompu, ou un coffre qui ne se lit pas, laisse la question ouverte pour le lancement suivant ; d'ici là, rien ne se rouvre. Une connexion y répond : la session ouverte ensuite ne se referme pas.
- Les extensions lisent le compte actif dans le groupe d'app, que la désinstallation efface : elles n'ouvrent rien avant l'app.

### Limite

La session retirée de l'appareil n'est pas fermée côté passerelle : elle y expire, comme après toute désinstallation. Elle se ferme depuis la liste des appareils connectés.
