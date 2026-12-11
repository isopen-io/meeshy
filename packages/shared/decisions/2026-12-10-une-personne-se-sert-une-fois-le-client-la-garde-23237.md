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
- **`GET /api/v1/users/identities?ids=`** : 100 identifiants au plus (ObjectId), compte requis (un invité de lien reçoit `403 ACCOUNT_REQUIRED`), une personne qui a bloqué le lecteur est absente comme un identifiant inconnu, aucune présence ni colonne voisine, réponse triée par identifiant sous ETag fort et `Cache-Control: private, no-cache`, 60 requêtes par minute et par compte, en fail-closed (`skipOnError: false`), et un budget d'identifiants distincts par compte (#23280, ci-dessous).
- **Clients** : aucun n'annonce encore `identity-ref`. iOS (#23276), web (#23274) et Android (#23275) l'annoncent quand ils résolvent toutes les surfaces réduites.

### Le balayage des inscrits est borné par un budget d'identifiants distincts, pas par une relation (#23280, 2026-12-11)

**Constat** (audit de #23242, constat 2) : 100 identités par requête à 60 requêtes par minute, soit ~6 000 identifiants par minute et par compte, comptes cachés de la recherche compris. Les ObjectId sont en partie prévisibles (horodatage, compteur) : c'était un balayage des inscriptions récentes.

**Décision : un budget de 5 000 identifiants DISTINCTS par compte et par 24 heures** (`services/gateway/src/utils/identity-lookup-budget.ts`).

- Un ensemble Redis par compte (`identities:distinct:d:<id>`), mis à jour par un script Lua atomique, chaque ObjectId rangé sur ses 12 octets binaires. La fenêtre est FIXE : elle part du premier identifiant demandé et ne se repousse pas, donc un compte peut obtenir 5 000 identifiants juste avant son expiration et 5 000 juste après. C'est assumé : la borne vaut par jour, pas par minute.
- **Redemander un identifiant déjà demandé ne coûte rien** : un client cache-first revalide, rattrape une version changée ou relit une entrée évincée sans dépenser. Un identifiant inconnu coûte autant qu'un connu : c'est le balayage qu'on compte.
- **Tout ou rien** : un lot qui ferait déborder est refusé en entier et ne consomme rien. Servir une partie inviterait à redécouper le lot pour grappiller le reste.
- Le budget est vérifié avant toute lecture de la base. Au-delà : `429`, `code: IDENTITY_LOOKUP_BUDGET_EXCEEDED`, `Retry-After` (le reste de la fenêtre).
- **Fail-closed** : une erreur de Redis rend `503`, `code: IDENTITY_LOOKUP_BUDGET_UNAVAILABLE`, sans lecture de la base. C'est l'inverse de `contact-identifier-budget.ts`, et c'est voulu : ce budget est la seule borne d'une lecture d'annuaire. Sans Redis configuré (tests, poste local), le magasin est la mémoire du processus.
- **Calibrage** : la liste réduite porte au plus cinq participants et l'auteur du dernier message par conversation, soit 300 personnes par page de 50 ; le cache iOS en garde 4 000 (`KnownPeopleCache`). Un client qui réapprend son cache ENTIER dans la journée tient dans 5 000. Un balayage passe de ~8,6 millions d'identifiants par jour à 5 000.
- **Côté client** : `IdentityRefResolver` traite tout échec de `identities(ids:)` comme un échec réseau (`try?`) et laisse le cache intact. Le `429` est aujourd'hui rejoué par le pipeline de l'`APIClient` (trois tentatives, attente plafonnée à 30 s) : un coût de requêtes, sans effet sur ce qui s'affiche. Son entrée dans `neverReplayed429Codes` est #23291.
- **Ce que le budget ne tient pas encore**, chacun sous son issue, toutes à livrer avant qu'un client annonce `identity-ref` : la liste continue de réduire les personnes d'un lecteur dont le budget est épuisé, qui les perdrait jusqu'à la fin de la fenêtre (#23289) ; des comptes multiples depuis une même adresse cumulent leurs budgets (#23290) ; Redis tourne en `volatile-lru`, donc une pression mémoire peut effacer un budget en silence (#23292).

**Écarté : ne servir que les personnes que le lecteur a une raison de connaître** (co-participants, amis, auteurs de contenus visibles).

1. **Le périmètre « auteurs de contenus visibles » n'est pas borné** : fil public, conversation globale, communautés publiques, commentaires, mentions, réels. Le vérifier par lot demande une requête par famille de contenu, chacune à maintenir quand une surface nouvelle se met à réduire ses personnes, et l'ensemble obtenu couvre à peu près tout compte actif : la restriction coûterait cher sans rien borner.
2. **Un faux refus serait définitif côté client** : une personne absente de la réponse est indiscernable d'un identifiant inconnu ou d'une personne qui a bloqué le lecteur, donc le client ne lui retrouverait jamais de nom. La réduction a pour règle de ne jamais rien perdre.
3. **La fiche `GET /users/:id` sert le même contenu à tout compte**, sans relation exigée : la restriction ne fermerait pas l'accès à l'identité, elle ne retirerait que la voie rapide, ce que le budget fait déjà. La conséquence se dit : les comptes cachés de la recherche restent lisibles par la fiche, à 300 requêtes par minute et par adresse, et le budget ne change rien à cela. La vraie fermeture est la décision produit #5383 (obéissance serveur à `hideProfileFromSearch` sur les fiches lues par identifiant).
