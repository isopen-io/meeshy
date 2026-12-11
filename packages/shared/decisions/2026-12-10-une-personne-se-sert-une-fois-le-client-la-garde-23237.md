## 2026-12-10 : Une personne se sert une fois, le client la garde, et la charge suivante n'envoie que son identifiant et sa version (#23237)

**Statut** : Accepté pour la loi client et pour le protocole cible. La loi client est livrée sur iOS. Le protocole se livre par étapes, chacune sous son issue.

### Contexte

Retour porteur du 2026-12-10 : le contour d'avatar doit arriver avec la liste des conversations, les réels, les posts et les stories, puis être réutilisé depuis le cache partout ailleurs, sans que le serveur le renvoie à chaque charge. C'est un mécanisme de réduction de bande passante à généraliser.

Mesure du 2026-12-10 sur `dev` :

- **Ce qui sert le contour** (`profileDecor.avatarRing`, via `servedPerson` / `authorProfileDecor`, `services/gateway/src/services/appearance/authorProfileDecor.ts`) : liste et fiche des conversations (`routes/conversations/core-list.ts`, `core-detail.ts`, `core-selects.ts`), messages (`messages-list-query.ts`, `socketio/messageNewPayload.ts`), participants (`participants-reads.ts`), `/sync` des conversations, posts, réels, stories et commentaires (`services/posts/postIncludes.ts`, `postReferences.ts`, `routes/posts/commentCarriers.ts`), annuaire et recherche (`routes/directory/people.ts`, `friend-request-parties.ts`, `ContactDirectoryService.ts`), cercles (`relations/relationIdentities.ts`), mentions, membres de communauté : 21 fichiers de production.
- **Ce qui ne le sert pas** : l'inventaire de #10957 (acteur de notification, `message:edited`, `replyTo.sender`, appels, `/sync` participants, listes secondaires), et jusqu'à ce lot le demandeur de « Tu es où ? ». Les surfaces correspondantes sont comptées dans le registre de `MessageAuthorRingTests`.
- **Caches de personnes existants** :
  - iOS : `UserDisplayNameCache` (SDK, nom par pseudonyme, mémoire seule, 2 000 entrées) et `CirclePeopleDirectory` (app, nom, avatar et contour par identifiant, mémoire de session, alimenté par le cache des amis et des fiches). Aucun ne répondait à « quel contour pour cet identifiant ? » au démarrage à froid.
  - web : `apps/web/src/lib/profile/known-people.ts`, nom et avatar par pseudonyme, mémoire de l'onglet, 200 entrées, sans contour.
  - Android : aucun cache de personnes transverse mesuré.
- **Mécanismes « une seule fois » déjà en place** : GET conditionnel applicatif (ETag fort sur le corps, `304`, `server.ts`), ETag faible de la fenêtre de messages (#19049), plan de champs `?fields=` de `/sync` (#4173), contenu adressé par empreinte des stickers (#23143). Aucun ne porte sur l'IDENTITÉ d'une personne : une page qui change d'un message renvoie le nom, l'avatar et le contour de chaque personne qu'elle cite.

### Décision

**1. Loi client : un cache de personnes par client, alimenté par toute charge qui sert une personne avec son contour, lu par toute surface qui n'a qu'un identifiant.**

- iOS : `KnownPeopleCache` (`packages/MeeshySDK/Sources/MeeshySDK/Cache/KnownPeopleCache.swift`). Table bornée (4 000 personnes, éviction des moins récemment vues par débordement), lue sans attente, persistée sur disque chiffrée par `DatabaseEncryption` et exclue de la sauvegarde (elle reflète des magasins chiffrés), lue au démarrage hors du fil appelant, vidée avec le compte (`CacheCoordinator.reset`).
- Il est alimenté à UN endroit : l'écriture d'une charge dans les stores du `CacheCoordinator` (conversations, messages, participants, fiches, fil, stories, amis), par le protocole `KnownPeopleCarrying`. Une nouvelle charge qui porte des personnes l'alimente en se déclarant porteuse, sans qu'aucun écran ait à le faire. Les mutations locales (`savePreservingFreshness`) ne l'alimentent pas : elles réécrivent d'anciennes données.
- Règle de fusion : ce qu'une observation ne porte pas garde ce qu'on connaissait, contour compris. Un modèle décodé ne distingue pas « servi sans contour » de « non servi » (ancien cache, charge qui ne sélectionne pas la colonne), et le SDK suit déjà cette règle pour la citation d'un message (`servedSenderRingJson`). Un contour RETIRÉ se propage donc avec la version d'identité (étape B), pas avant.
- Lecture : `ring(for: userId, served:)` rend le contour servi par la charge de la surface, sinon celui que le client connaît. Les surfaces de « Tu es où ? », des cartes et de la batterie l'emploient et sortent du registre des exceptions.

**2. Protocole cible : une VERSION d'identité voyage avec l'identifiant.**

- `identityVersion` est une empreinte courte (8 caractères hexadécimaux) du nom affiché, de l'avatar et du contour servis, calculée au moment de servir à partir des colonnes déjà jointes. Aucune migration, aucun compteur à tenir : changer de contour ou de nom change l'empreinte.
- Étape A (livrée) : chaque charge sert l'identité complète, les clients la gardent.
- Étape B (additive) : chaque personne servie porte aussi `identityVersion`. Un ancien client l'ignore.
- Étape C : un client qui annonce la capacité `identity-ref` (`X-Meeshy-Capabilities`, `utils/client-capabilities.ts`) reçoit, dans les listes, une personne réduite à `{ id, identityVersion }`. Il la résout dans son cache et ne demande que les identités inconnues ou de version différente, par lot, à une route d'identités servie sous ETag. Sans l'en-tête, la charge est EXACTEMENT celle d'avant.
- Les règles de visibilité ne changent pas : la route d'identités applique les mêmes portes que les charges dont elle prend le relais (blocage, découvrabilité, présence jamais incluse).

**3. Rétrocompatibilité (#9223).** L'identité complète continue de voyager vers tout client qui n'annonce pas `identity-ref`. Elle ne se retire pour personne tant que l'usage des versions qui ne l'annoncent pas n'est pas mesuré nul, ou qu'une version minimale n'a pas invité à mettre à jour.

### Alternatives écartées

- **Un compteur `User.identityVersion` en base** : une migration, une écriture de plus à chaque changement de profil, et un oubli possible à chaque nouveau champ d'identité. L'empreinte se dérive de ce qui est servi et ne peut pas diverger.
- **Une table `people` hissée en tête de chaque réponse** : elle déduplique à l'intérieur d'une page, pas d'une page à l'autre, et change la forme de toutes les réponses pour tous les clients.
- **Un cache par écran** (ce que faisaient `CirclePeopleDirectory` et `known-people.ts`) : chaque écran réapprend la même personne et aucun ne sert l'écran qui n'a qu'un identifiant.

### Conséquences

- Une surface qui n'a qu'un identifiant affiche le contour dès que la personne a été vue dans une liste, sans requête.
- La charge des listes ne baisse qu'à l'étape C ; la mesure du poids d'une page de `GET /conversations` avant et après se fait dans son issue.
- Le web (#23240) et Android (#23241) adoptent la même loi. La passerelle sert les étapes B et C sous #23242 ; les dernières surfaces iOS sous #23243.

### Livraison des étapes B et C côté passerelle (#23242, 2026-12-11)

- **Site unique** : `packages/shared/utils/person-identity.ts` — `identityVersion()` (les 64 premiers bits du SHA-256 de `[username, displayName, avatar, contour]` en UTF-8, seize caractères hexadécimaux ; absent et `null` se valent — 32 bits se forçaient hors ligne en choisissant un nom affiché qui garde la version d'un autre, audit du lot), `withIdentityVersion()`, `reducedToIdentityRef()` et la capacité `IDENTITY_REF_CAPABILITY`. La passerelle l'emploie par `accountIdentityVersion()` et `servedPerson()` (`services/appearance/authorProfileDecor.ts`).
- **La version est celle du COMPTE** tel que `GET /users/identities` le sert, contour résolu compris. Elle n'est posée que si la jointure sélectionne les quatre colonnes : une identité partielle aurait une autre version, et un client la redemanderait sans fin.
- **La réduction ne perd jamais rien** : une personne n'est réduite que si l'empreinte de ce qui est SERVI égale sa version. Un nom ou un avatar LOCAL de participant part donc entier, et une personne qui a BLOQUÉ le lecteur aussi : la route par lot la tait, la réduire lui retirerait pour toujours ce que la liste lui servait (`withIdentityRefs`, une lecture du blocage par page). Contrat de lecture au niveau participant de `GET /conversations` : `displayName` / `avatar` ABSENT vaut celui du compte, `null` reste `null` ; le contour du participant se retrouve par la version de son compte.
- **Périmètre de la réduction** : `GET /conversations` (compte de chaque participant, auteur du dernier message). Les messages, le fil et les commentaires portent la version (étape B) sans réduction ; les étendre se fait sous une issue, client par client.
- **`GET /api/v1/users/identities?ids=`** : 100 identifiants au plus (ObjectId), compte requis (un invité de lien reçoit `403 ACCOUNT_REQUIRED`), une personne qui a bloqué le lecteur est absente comme un identifiant inconnu, aucune présence ni colonne voisine, réponse triée par identifiant sous ETag fort et `Cache-Control: private, no-cache`, 60 requêtes par minute et par compte, en fail-closed (`skipOnError: false`). Le budget journalier d'identifiants distincts qui bornera le balayage des inscrits est #23280, à livrer avant toute annonce client.
- **Clients** : aucun n'annonce encore `identity-ref`. iOS (#23276), web (#23274) et Android (#23275) l'annoncent quand ils résolvent toutes les surfaces réduites.
