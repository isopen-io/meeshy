## Le nom personnel d'un contact vient du carnet à la réconciliation, suit dans la conversation, et se vide vers le nom de profil

**Date** : 2026-12-03 · **Issues** : #21414, #21416 · **Statut** : appliqué

### La décision

Chaque utilisateur porte, pour chaque compte qu'il connaît, au plus UN nom
personnel : la ligne `ContactAlias` (`ownerId`, `targetUserId`, `name`, `source`).

- **Elle naît à la réconciliation** du carnet (`ContactDirectoryService.sync`,
  `contact-joined`), avec le nom du carnet À CE MOMENT. Une ligne existante
  n'est jamais reposée : ni un nom choisi à la main, ni un nom VIDÉ ne sont
  écrasés par une synchronisation ultérieure.
- **Elle suit dans la conversation directe** qui naît (acceptation d'une demande
  d'ami, `POST /conversations` direct) : `nommerDepuisLeCarnet` l'écrit en
  `UserConversationPreferences.customName` par le writer unique. Un `customName`
  déjà choisi n'est jamais écrasé ; rien n'est écrit quand le nom égale le nom
  de profil.
- **Elle se change et se vide** par `PUT /directory/people/:userId/contact-name`
  (`{ name: string | null }`). Vidée (`name` nul), les clients affichent le nom
  de profil. Les tête-à-tête de la paire dont le nom était vide ou égal à
  l'ancien nom personnel suivent ; un nom de conversation choisi à la main ne
  bouge pas. Le nom de la conversation reste renommable séparément.

### Ce qui a été écarté

- **Lire `UserContact.displayName` en direct à chaque affichage** : le nom
  changerait à chaque synchronisation, et un nom vidé reviendrait.
- **Annoncer le nom au pair d'un tête-à-tête silencieux** : la diffusion de
  préférence lui apprendrait l'existence d'une conversation qu'il ne voit pas
  encore (`unannounced`).

### Conséquences

- Les contacts rapprochés AVANT ce lot n'ont pas de ligne : `aliasesOf` se
  replie en lecture sur le carnet, sans écrire.
- La purge de compte efface les lignes des deux côtés (`ownerId`, `targetUserId`).
- L'index unique `(ownerId, targetUserId)` se crée en production sur feu vert
  du porteur.
- La fiche d'une personne sert `contactName` avec l'expansion `relation`
  (`GET /directory/people/:handle?expand=relation`) : « Renommer » se fait
  depuis le profil comme depuis la liste.
- Une amitié née hors de l'acceptation d'une demande (rituel du Sang,
  parrainage) n'ouvre aucune conversation : son tête-à-tête naît par
  `POST /conversations`, qui le nomme. Un contact rapproché APRÈS l'amitié
  nomme les tête-à-tête déjà ouverts, à la synchronisation du carnet
  (`nommerLesTeteATete`). Le rapprochement fait à l'ARRIVÉE d'un compte ou au
  changement de son numéro (`contact-joined`) pose le nom sans toucher aux
  conversations : ce chemin n'a pas la passerelle temps réel sous la main.
