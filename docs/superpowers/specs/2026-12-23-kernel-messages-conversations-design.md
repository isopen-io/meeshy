# Le Kernel garde messages, conversations, communautés et publications — conception (#26054)

Date : 2026-12-23, amendée le même jour par trois décisions du porteur (D3, D9, D10). Jalon 392, issues #26054 à #26060. Relevé sur `dev` local `7275a1dc381`, arbre partagé.
Statut : **révision 3**. Second audit : lot 1 accepté sous condition, les conditions sont intégrées ici ; les autres lots se réauditent avant leur code.
Convention : **[lu]** = constaté dans le code, avec fichier:ligne ; **[supposé]** = à vérifier par le lot qui s'en sert.

## Résumé

**Garder un message.** « Ajouter au Kernel » fabrique une copie complète du message : texte, traductions, auteur, date, photos, sons. La copie est chiffrée sur le téléphone. Elle reste lisible si la conversation, le message ou le compte de l'auteur disparaît. Un message éphémère, à vue unique ou flouté ne se garde pas.

**Revenir à la conversation.** Le message gardé porte un lien. Si la conversation est elle aussi dans le Kernel, on y reste. Sinon on passe dans les Chats et le Kernel se ferme aussitôt, ou après 1 ou 5 minutes si on l'a réglé ainsi.

**Garder une publication.** C'est un signet privé, pas une copie : le Kernel garde le lien, la carte se lit en direct. Supprimée, elle le dit.

**Verrouiller une conversation** la déplace dans le Kernel. Elle disparaît des Chats, de la recherche, du partage, des widgets et de Siri, sur tous les appareils. Ses notifications disent seulement « Nouvelle notification », comme quand on a coupé les aperçus. On la lit dans le Kernel, avec le code.

**Ce qui n'est pas protégé.** Déplacer *cache*, cela ne *chiffre* pas. Si la conversation n'était pas chiffrée de bout en bout, Meeshy peut toujours lire ses messages, et les autres participants gardent les leurs. Meeshy sait aussi quelles conversations ont été déplacées : c'est nécessaire pour les cacher partout. L'écran le dit.

**Si le Kernel est détruit.** Les copies sont perdues pour toujours. Une conversation déplacée ne revient pas toute seule dans les Chats : elle reste cachée. Son propriétaire la reprend avec le mot de passe de son compte, après trois jours d'attente annoncés sur tous ses appareils.

**Par quoi commencer.** Garder un message (#26055) se livre seul, sans attendre le reste. Déplacer une conversation est le lot le plus risqué : il touche toutes les portes de lecture du serveur et passe par un audit avant fusion.

## 1. Ce qui existe

| Constat [lu] | Où | Conséquence |
|---|---|---|
| La catégorie est un enum strict sur iOS, dans l'état du coffre, la réponse d'ouverture et chaque élément | `packages/MeeshySDK/Sources/MeeshySDK/Kernel/KernelService.swift:19`, `:44-48`, `:68-72`, `:90-94` | Une cinquième valeur dans `categories` fait échouer le décodage **entier** : le bon code ne rouvrirait plus le coffre |
| Même enum strict sur Android ; `coerceInputValues` n'aide pas, le champ n'a pas de valeur par défaut | `apps/android/core/kernel/.../service/KernelWire.kt:8`, `:51`, `:64`, `:83` ; `KernelService.kt:227-230` | Même panne |
| Les champs JSON inconnus sont ignorés (Swift par défaut, Kotlin `ignoreUnknownKeys`) | `KernelService.kt:228`, `KernelManifest.kt:51` | Un champ **ajouté** ne casse personne |
| La création exige une clé pour **chaque** catégorie connue du serveur | `services/gateway/src/services/kernel/KernelVaultService.ts:346` | Allonger `KERNEL_CATEGORIES` empêcherait un ancien client de créer son Kernel |
| `isKernelCategory` sert à la fois à filtrer l'ouverture et à valider un élément | `KernelVaultService.ts:471`, `:768`, `:826` | Les deux usages doivent se séparer |
| Le web n'a que la page de destruction | `apps/web/src/routes/kernel-destroy.tsx` ; #21489 ouvert | Rien à casser sur le web, rien à y livrer avant #21489 |
| Une ligne indéchiffrable est écartée en silence | `KernelVaultModel+Items.swift:130-131` | À ne pas reproduire pour les messages |
| Un dossier n'est plus lu au-delà de 2 000 lignes, sans le dire | `KernelVaultModel+Items.swift:70`, `:96` ; `KernelLibrary.kt:72`, `LISTING_CEILING` | Des pièces rangées comme des lignes pousseraient des messages hors de la liste : une seule ligne par message (D2) |
| Déposer un `clientItemId` déjà connu rend l'élément existant, sans son enveloppe | `KernelVaultService.ts:775-776` ; `routes/me/kernel.ts:199` ; `KernelService.swift:370` | Un second appareil qui reprend un dépôt `PENDING` y enverrait des parts sous une autre clé (D5) |
| `lastPasswordChange` n'est écrit ni par le changement depuis le profil ni par la réinitialisation d'un administrateur | `routes/users/profile-credentials.ts:167-170` ; `services/admin/user-management.service.ts:640-646` | Il ne peut pas servir de garde tel quel (D6) |
| Sortir efface les clés puis révoque la session ; l'arrière-plan aussi | `KernelVaultModel.swift:370`, `:388`, `:409` | Un délai est une exception à écrire, pas un réglage existant |
| Session serveur : 15 min glissantes | `KernelVaultService.ts:66`, `:604-613` | Borne haute de tout délai local |
| `sweep()` n'est appelé par aucune tâche ; aucun quota | recherche dans `services/gateway/src` ; `KernelVaultService.ts:838` ; #21490 | Préalable à toute copie automatique |
| La base arrondit la taille, mais les parts sont stockées telles quelles | `KernelVaultService.ts:782` contre `routes/me/kernel.ts` (`PUT …/parts/:n`) | La taille exacte est visible sur le stockage, pour un texte **comme pour une photo** : tout se bourre **avant** scellement |
| La sortie de contenu a une loi unique ; le flou n'en fait pas partie, l'appelant le compose | `packages/MeeshySDK/Sources/MeeshySDK/Models/ContentExitLaw.swift:28-29`, `:161`, `:203` | Portillon tout trouvé |
| Aucun réglage « mon message ne s'enregistre pas » trouvé dans le schéma ni dans les types | recherche `allowSave`, `allowDownload`, `canSave`… | Le critère de #26055 « que son auteur interdit d'enregistrer » n'a **aucune donnée** derrière lui aujourd'hui |
| Le verrou par PIN est local à l'appareil et laisse la ligne dans la liste | `apps/ios/Meeshy/Features/Main/Services/ConversationLockManager.swift:77`, `:118` | Ce n'est pas un déplacement ; ses points de passage iOS se réutilisent |
| Son miroir écrit la liste des conversations verrouillées en clair dans le groupe d'apps | `apps/ios/MeeshyNotificationExtension/NSELockedConversationMirror.swift:51-84` | À ne pas étendre au Kernel : la liste serait lisible sans code |
| La liste a déjà une clause de périmètre par lecteur et des pierres tombales | `routes/conversations/utils/list-viewer-scope.ts:42`, `utils/delta-tombstones.ts:67` ; iOS `ConversationDeltaRules.swift:156` | Un ancien client sait déjà retirer une ligne |
| 71 fichiers de la passerelle emploient `PARTICIPATION_VIVANTE`, d'autres `isActive` nu | `packages/shared/utils/participation-vivante.ts:43` | Fermer « à la main » en oublierait : il faut un cliquet |

## 2. Décisions

### D1. Modèle : un dossier « KEPT » à côté des quatre catégories

**Choix.** `KERNEL_CATEGORIES` ne bouge pas. Une seconde liste, `KERNEL_FOLDERS = [...KERNEL_CATEGORIES, 'KEPT']`, valide les éléments. Messages, publications et références de communauté vivent tous dans `KEPT` ; leur nature est **dans le manifeste chiffré**. Seul un message y est une copie ; les deux autres sont des liens (D9, D10). Une conversation déplacée n'est pas un élément : c'est un marqueur (D3).

**Raison.** Le serveur apprend combien d'éléments sont gardés, quand, et un palier de taille ; pas s'il s'agit de messages, de publications ou de communautés. Un genre futur ne demandera ni migration ni changement de serveur.

**Compatibilité.**

| Cas | Ce qui se passe |
|---|---|
| Ancien client, nouveau serveur | `categories` garde exactement ses quatre valeurs. Le dossier est servi dans un champ neuf, `folders`, que l'ancien client ignore. `KEPT` ne sort que si on le demande. |
| Nouveau client, ancien serveur | Pas de champ `supportedFolders` : l'entrée « Ajouter au Kernel » d'un message est absente. |
| Pas de Kernel, ou Kernel détruit | `supportedFolders: ["KEPT"]` est servi quand même : l'entrée est proposée, et garder mène d'abord à la création du Kernel. C'est une constante du serveur, la même pour tous. `folders` reste absent : il dit l'état d'un dossier, et il n'y en a pas. Un `folders` vide aurait mélangé les deux, sans nommer le dossier connu. |
| Coffre créé avant | Pas de clé `KEPT`. Le nouveau client la crée au premier message gardé, coffre ouvert, scellée sous MK. |
| Deux appareils la créent ensemble | L'unicité `[vaultId, category]` tranche ; le perdant reçoit la clé du gagnant et l'ouvre avec MK. **Une clé existante ne s'écrase jamais** : ce serait perdre tout le dossier. |
| Ancien client qui change le code | Il ne ré-enveloppe que MK (`KernelVaultService.ts:661-666`) : `KEPT` reste lisible. |
| Genre inconnu d'un client | Ligne « Élément d'une version plus récente, mets Meeshy à jour ». Une ligne qui ne se déchiffre pas dit autre chose : « Élément illisible ». Aucune n'est écartée en silence. |

**Ce qu'on perd.** Pas de code propre par genre, et pas de code propre pour `KEPT` en première version. Pas de compte par genre avant ouverture. Un ancien client ne dit pas que ces éléments existent.

**Amendé le 2026-12-30 (#26896).** Un genre peut avoir son propre code, si la personne le demande dans les réglages. Il quitte alors `KEPT` pour son dossier : `KEPT_MESSAGE`, `KEPT_POST` ou `KEPT_COMMUNITY`. Le serveur apprend combien ce dossier contient, et l'app le dit au moment du choix. Sans cette demande, rien ne change : tout reste dans `KEPT`, sans genre visible. Un ajout va toujours à `KEPT` et ne demande pas ce code ; il rejoint son dossier quand on ouvre celui-ci. Décision : `services/gateway/decisions/2026-12-30-un-genre-garde-a-part-dans-le-kernel-a-son-dossier-et-son-code-26896.md`.

**Écarté.** Ranger un message dans `DOCUMENT` ne demandait aucun changement de serveur, mais un client livré l'aurait montré comme un fichier inconnu, avec le nom de l'auteur. Quatre catégories neuves auraient dit au serveur ce que l'on garde.

### D2. La copie d'un message

**Un message gardé = UN élément du Kernel.** Son manifeste scellé porte tout le corps : texte, traductions, auteur, portrait, description des pièces. Son contenu scellé porte les fichiers, bout à bout, puis du bourrage. Il n'y a ni élément « pièce », ni parent, ni lien entre lignes.

| Ce que cela règle | Comment |
|---|---|
| Une taille qui trahit une photo connue | le total est bourré par paliers ; la taille de chaque pièce n'existe que dans le corps scellé |
| La limite de 2 000 lignes | une ligne par message, et tout ce qu'il faut pour ouvrir les pièces est dans cette ligne |
| Un message à moitié gardé | une seule validation : il est entier ou il n'est pas là |
| Des pièces orphelines | il ne peut pas y en avoir ; aucun ménage automatique n'existe côté app |
| Une pièce échangée par le serveur | tout est scellé sous la même clé, rang par rang ; le champ `sha256` de la première version n'a plus de rôle et disparaît |

**Lecture.** La liste se charge page après page, au défilement, **sans plafond**. Elle ne garde en mémoire que l'auteur, la date et l'extrait ; le corps entier se relit par `GET /me/kernel/items/:id`. La recherche parcourt toutes les pages et dit où elle en est. Une pièce se lit en ne demandant que les parts qui la contiennent.

**Instantané.** Au geste, l'app fige le corps : texte, traductions, auteur, citation, liste des pièces. Elle télécharge ensuite les pièces absentes. Rien d'arrivé après n'entre dans la copie. **Un nouvel essai renvoie exactement ce corps**, avec le même `clientItemId` et la même clé, tant que l'app vit. Après un arrêt de l'app, la garde est perdue et se refait ; elle le dit au retour, sans nommer le message.

**Portillon, lu deux fois** : au geste, puis juste avant la validation finale. Refus si le message est supprimé, expiré, éphémère, à vue unique ou flouté (lui ou une de ses pièces), si l'accès à la conversation est perdu, s'il n'est pas encore envoyé, ou s'il n'a pas pu être déchiffré. Au second refus, l'app retire son dépôt `PENDING` et dit « Ce message n'est plus disponible ».
- Cette relecture se fait **dans l'état local**, jamais par une requête sur le message : demander ce message juste avant de valider dirait au serveur lequel on garde. Résidu : une suppression que l'appareil n'a pas encore reçue.
- Le serveur ne peut pas faire respecter ce portillon. Un client modifié peut tout copier, comme une photo de l'écran.
- « Interdit d'enregistrer » : aucune donnée n'existe. Si un tel réglage naît, il se branche ici. #26055 ne doit pas annoncer cette garantie.

**Ce qui est gardé, type par type.**

| Message | Gardé | Pas gardé |
|---|---|---|
| Texte | original, langue, toutes les traductions présentes sur l'appareil | réactions, accusés, effets visuels |
| Photo, vidéo, fichier | le fichier d'origine, `name`, titre, texte alternatif et légende avec leurs traductions | variantes réduites ; une vignette de 256 px au plus est dans le corps |
| Vocal, message d'appel vocal | la piste d'origine, la transcription, ses traductions, **et** la piste traduite écoutée ce jour-là si elle est déjà sur l'appareil | les autres pistes traduites, le modèle de voix |
| Sticker emoji | son emoji | |
| Sticker d'un pack | sa référence et son texte alternatif | l'image : les droits d'un pack tiers ne couvrent pas une copie [supposé] ; retiré, il devient son texte |
| Sticker personnel, gabarit | l'image que l'auteur a envoyée, sa référence, son texte | |
| Sticker ou GIF **KLIPY** | référence du fournisseur, titre, dimensions. **Aucun fichier** : aucun réhébergement (`CLAUDE.md`, clés des services tiers) | l'image ; elle se recharge chez KLIPY au toucher, jamais toute seule |
| Lieu fixe | coordonnées, nom, adresse | l'image de carte |
| Position en direct, même terminée | **refusé** (`SharedPlace.live` non nul) | |
| Sondage | question, options, comptes visibles ce jour-là, mon vote | qui a voté quoi ; les comptes, s'ils m'étaient cachés |
| Message transféré | le contenu, la mention « Transféré », l'auteur d'origine s'il était affiché | la conversation d'origine |
| Réponse à un message | la citation, si `quotedContentMayLeave` l'autorise (`ReplyReference+Follow.swift:116`) ; sinon « message cité non gardé » | le fichier cité |
| Réponse à une story ou une humeur | mon texte ou le sien, l'auteur de la story, l'emoji de l'humeur | le contenu de la story, sa vignette |
| Liens | l'adresse d'origine | l'adresse suivie `/l/<jeton>` : l'ouvrir compterait un clic et dirait ce qu'on relit. Un `m+<jeton>` dont la cible est inconnue reste tel quel, inactif. Aucun aperçu chargé tout seul |
| Avis système, appel, arrivée, capture, annonce, publicité | **refusé** ; seuls les messages d'une personne ou d'un agent se gardent | |
| Type inconnu de l'app | **refusé** : « Mets Meeshy à jour pour garder ce message » | |

**Auteur.** Seul le nom affiché est obligatoire. `userId` et `username` manquent pour un invité ou un compte supprimé ; `isGuest` le dit. Le portrait est une miniature de 96 px dans le corps : une adresse distante cesserait de répondre, et la consulter dirait au serveur ce que l'on relit.

**Rien n'est jamais effacé sur la seule parole du serveur.** Une ligne absente, une part manquante, une erreur 404 ou un déchiffrement raté s'affichent. Seul un geste de la personne supprime un message gardé, à une exception près : la copie **en trop** du même objet, dans la même version, une fois l'autre relue en entier (« Un objet, une copie », ci-dessous).

**Un objet, une copie** (#26484, #26485). Un même message, une même publication, une même communauté ou un même média n'a qu'une copie dans son dossier. Kernel ouvert avec le code, l'app le reconnaît avant d'ajouter et dit « Déjà dans ton Kernel ». Ajouté sans code, elle dit « Gardé », et la copie en trop part à une ouverture suivante. La loi est commune aux trois plateformes (`packages/shared/types/kernel-object.ts`) :
- **La marque** est le champ facultatif `object`, au premier niveau du manifeste scellé (§ 3). Seule une copie marquée peut partir. Deux doublons d'avant cette version restent, visibles, jusqu'à un geste.
- **Celle qui reste** : l'ajout avec code, sinon la copie sans marque, sinon le plus petit `_id`.
- **Un message modifié entre deux gardes** est le même objet dans une autre version : les deux copies restent. Une traduction, une piste traduite, une transcription ou des votes en plus ne font pas une autre version ; ceux que seule la copie retirée portait partent avec elle.
- **Au moindre doute, les deux restent** : média illisible, clé écrite deux fois, bourrage qui n'est pas un texte, nombre hors de portée, texte coupé au milieu d'un emoji, champ d'une version plus récente sur la copie qui partirait, pièce de rôle inconnu, octets différents, relecture incomplète.
- **Une copie à marque douteuse ne part jamais et n'en fait partir aucune, à une exception près** : ajoutée avec code, elle fait partir la copie marquée ajoutée sans code. Le code prouve d'où elle vient ; sa marque n'y ajoute rien.
- **Le même média ajouté deux fois sans code sous deux noms ou deux sources reste en double.** C'est bien le même objet, mais rien n'authentifie un ajout sans code : la copie qui reste ne doit rien contredire ni ajouter, nom et source compris. Un message dont les votes, un nom affiché ou une vignette ont changé entre deux ajouts sans code reste donc aussi en double. Si l'une des deux fut ajoutée avec code, l'autre, si elle est marquée, part.

**Un code propre sur Images ne couvre pas une photo gardée dans un message.** Défaut choisi : elle s'ouvre avec le code du Kernel, comme le reste du message. Garder ce message est un autre geste, et le code d'un dossier protège ce qui est dans ce dossier. L'app le dit aux deux endroits : dans le réglage du code propre, **« Les photos gardées dans un message s'ouvrent avec le code du Kernel »** ; et au moment de garder, si Images, Vidéos, Documents ou Audio a son code.
Écarté : demander le code d'Images pour garder un message qui porte une photo. C'est la seule fermeture réelle, mais elle impose deux codes pour un geste courant.

**Ce n'est pas une preuve.** Rien ne prouve que l'auteur a écrit ce texte. L'écran dit « Copie gardée le … », jamais « certifié ».

**Ce qu'on perd.** Une pièce ne se supprime pas seule. Une photo déjà gardée dans Images est stockée deux fois. L'auteur qui supprime son message pour tous n'efface pas la copie déjà validée : c'est la directive, et cela mérite un avis de `conformite-juridique`.

### D3. Conversation déplacée : un marqueur côté serveur

| | Marqueur serveur | Liste chiffrée seule |
|---|---|---|
| Cachée sur un appareil neuf, sur le web, sur un ancien client | oui | **non** : visible jusqu'au code, ou toujours |
| Notifications neutres | oui, à la source | non : le nom et le texte partent chez Apple et Google |
| Ce que le serveur apprend | **ce compte juge cette conversation sensible, et depuis quand** | rien |
| Ce que l'appareil verrouillé garde | rien | la liste, lisible sans code |

**Choix : le marqueur.** La liste seule ne tient pas « plus visible dans aucun filtre », et elle laisserait les notifications parler. Le serveur connaît déjà l'appartenance ; il apprend un fait de plus, et ce fait est délicat : il désigne ce que la personne veut cacher.

**Où.** Un modèle séparé, `KernelConversation`. Ni une colonne de `Participant`, que d'autres membres peuvent se voir servir, ni une colonne des préférences, diffusées à tous les appareils (`conversationPreferencesSync.ts:55`). Aucun `include` existant ne peut le laisser sortir.

**Règle d'accès.** Lire **ou écrire** dans une conversation déplacée exige l'authentification du compte **et** une session Kernel valide de la même époque. Sans elle, chaque route répond **octet pour octet ce qu'elle répond à qui n'est pas membre** (par exemple le 403 de `messages-send.ts:350`), jamais une erreur propre au Kernel. Un marqueur illisible ferme.

**Écrire sans session.** L'accepter aurait fait un détecteur : l'envoi passe, la lecture échoue, donc la conversation est cachée. Une seule exception : pendant 24 h après le déplacement, une session du compte ouverte **avant** lui peut encore vider sa file d'attente (réponse réduite à l'identifiant). Ensuite, l'ancien client reçoit un refus lisible, comme l'exige #9223. Pendant ces 24 h, cet appareil-là peut servir de détecteur.

**Écrire à quelqu'un.** Aujourd'hui, `POST /conversations` rend le tête-à-tête existant, avec son contenu de ligne (`core-lifecycle.ts:273-293`, réponse `:342-347`). Fermer ce seul cas désignerait la personne. Règle uniforme : **si le compte a au moins une conversation déplacée et qu'aucun tête-à-tête visible n'existe avec cette personne, toute ouverture sans session répond la même chose, qu'il y en ait un caché ou non** : « Ouvre ton Kernel pour commencer cette conversation ». Le contrôle se fait avant toute recherche du tête-à-tête, pour que le délai de réponse ne parle pas non plus. Le bouton « Écrire » d'une fiche suit la même règle. Un second tête-à-tête n'est jamais créé.
**Ce qu'on perd.** Qui a déplacé une conversation doit ouvrir son Kernel pour écrire à quelqu'un de nouveau. Et ce message dit qu'il existe *une* conversation déplacée, sans dire laquelle. **Tant qu'une conversation attend sa reprise, aucun nouveau tête-à-tête ne s'ouvre**, même avec un Kernel recréé : la réponse « en attente de reprise » est la même pour toute personne sans tête-à-tête visible, qu'il y en ait un caché ou non. Sans cela, dix codes faux et un Kernel neuf suffiraient à tester chaque contact. Les tête-à-tête visibles et les groupes ne changent pas.

**L'entrée est « Verrouiller ».** Décision du porteur, 2026-12-23 : « pour les conversations c'est une sorte de déplacement la feature lock des conversations les mene dans le kernel ! » Pas de seconde action.

*L'existant [lu].* Le verrou est **local** : le serveur et le web n'en ont pas.

| | Code | Ce qu'il cache | Fin |
|---|---|---|---|
| iPhone, `ConversationLockManager.swift` | code maître à 6 chiffres et un code à 4 chiffres par conversation, dans le trousseau, biométrie possible | dernier message, frappe, brouillon, aperçu, recherche, widget, bannières ; **la ligne et le nom restent** | effacé à la déconnexion |
| Android, `EncryptedConversationLockStore.kt` | les mêmes, dans un magasin chiffré, biométrie non relevée | ouverture, bannières, recherche, préchargement ; la ligne reste | effacé à la déconnexion |
| Web, serveur | rien | rien | |

*Règle, validée le 2026-12-23.*
1. « Verrouiller » mène au Kernel dès que le serveur sait déplacer et que la conversation peut l'être. Même mot, même place ; la confirmation dit ce qui change. « Déverrouiller » se fait Kernel ouvert et la rend aux Chats **sans aucun code** ; l'app le dit avant de confirmer.
2. **Les conversations déjà verrouillées ne bougent pas toutes seules.** Leur code local continue. Les déplacer d'office les ferait disparaître des autres appareils et dirait au serveur, sans accord, lesquelles sont sensibles. Il faut de toute façon le Kernel ouvert.
3. À la première ouverture du Kernel, une seule proposition : « 3 conversations verrouillées. Les amener ici ? », toutes ou une par une, après le code maître. Les codes locaux s'effacent à la déconnexion : la proposition ne vise jamais les conversations d'un autre compte. « Plus tard » garde tout tel quel ; l'offre reste dans les réglages du Kernel. Elle ne cite aucun nom avant ce code.
4. Ordre sûr : le serveur confirme, l'appareil purge, puis le code local s'efface. Un arrêt au milieu laisse deux verrous, jamais aucun. Purge échouée : le code local reste et la purge se rejoue au lancement. Un **autre appareil** garde son code local jusqu'à ce qu'il ait vu le déplacement ; il purge alors, puis efface ce code, dans le même ordre.
5. **Pas de Kernel** : « Verrouiller » propose de le créer, puis déplace. Si la personne renonce, rien n'est verrouillé et l'app le dit. Jamais un repli silencieux sur l'ancien code.
6. **Conversation chiffrée de bout en bout** : elle ne se déplace pas avant le lot 5. « Verrouiller » y pose le code local, et **l'interface montre que ce n'est pas le Kernel** :
   - avant de confirmer : « Verrouillée sur cet appareil seulement. Elle reste dans tes Chats, pas dans ton Kernel. » ;
   - ensuite, la ligne et la fiche disent « Verrouillée sur cet appareil ». L'icône et le nom du Kernel n'y paraissent jamais ;
   - elle ne compte pas parmi les conversations du Kernel, qui ne la propose pas (point 3) avant le lot 5.
   Face à un ancien serveur, le même code local et les mêmes mots.
7. **Ancien client** : la conversation déplacée disparaît de sa liste ; son code local n'ouvre plus rien. S'il en verrouille une autre, elle reste locale, et la nouvelle version la proposera (point 3).
8. **Un déplacement vers le Kernel ne se fait pas hors ligne, et l'app le dit** : « Pas verrouillée : il faut une connexion. » Rien ne se met en file, aucun cadenas ne s'affiche, aucun code local ne se pose à la place. Une conversation qui avait déjà son code local le garde. Si la réponse se perd après l'envoi, l'app dit « On ne sait pas encore », relit l'état du serveur, puis affiche ce qu'il est. « Verrouillée » ne s'affiche que confirmé. Un verrou local (point 6) n'a pas besoin du réseau et se pose hors ligne, sous son propre nom. Si l'app ne connaît pas encore les capacités du serveur, elle refuse, sans se rabattre sur lui.
9. **Pertes à dire** : verrouiller demande désormais le réseau et le Kernel ; ouvrir demande le code du Kernel, plus celui à 4 chiffres ni le visage ; le serveur apprend quelles conversations sont verrouillées ; elles quittent le web ; dix codes faux détruisent le Kernel et imposent la reprise (D6).

**Le geste.** `PUT` idempotent, coffre ouvert, en ligne seulement. L'app refuse tant qu'un message est en attente d'envoi. La confirmation dit : ce que Meeshy voit encore (D4), que la conversation disparaît du web et des versions anciennes, et ce que ferait la destruction du Kernel (D6).

**Étape du 2026-12-28 (directive du porteur, #26776, #26777), en attendant le marqueur.** « La mise de chat dans le Kernel se fait lorsqu'on a protégé un chat » : le geste se fait donc en deux temps, et cette étape remplace les points 1 et 5 de la règle ci-dessus.
- « Verrouiller » garde son code local. Le chat quitte la liste ordinaire et vit derrière l'entrée « Chats protégés », montrée par un second tirage de la liste. Sa roue dentée peut remplacer ce tirage par un code libre, tapé dans la recherche (#26798). Un balayage vers la droite y offre « Kernel », et nulle part ailleurs. Aucun widget ne le nomme ; le partage le propose encore (#26791).
- Le rangement est **local à l'iPhone** : la liste des chats rangés est au trousseau, le serveur n'apprend rien, le web et les autres appareils montrent encore le chat. L'app dit « dans le Kernel de cet appareil ».
- Un chat rangé garde son code local, ne paraît ni dans la liste, ni dans le widget, ni dans l'extension de partage, et ne s'ouvre que depuis la puce « Chats » du Kernel ouvert. Kernel absent ou détruit : il redevient un chat protégé, avec son code.
- Le marqueur serveur (D3, #26057) reste la cible ; il reprendra ces chats par la proposition du point 3.

**Une conversation E2EE attend le lot 5.** Ses messages arrivent quand le Kernel est verrouillé, et la copie déchiffrée de l'appareil peut être la seule [supposé] : il faut pouvoir la sceller sans code (#25158). D'ici là, « Verrouiller » y garde le code local.

### D4. Dire la vérité

Déplacer cache ; cela ne chiffre pas. Phrases proposées :

- Conversation non E2EE : **« Cachée de tes Chats. Meeshy peut encore lire ses messages : elle n'est pas chiffrée de bout en bout. »**
- Conversation E2EE : **« Cachée de tes Chats. Seuls les participants peuvent lire ses messages. »**
- Dans les deux cas : **« Les autres participants gardent leur copie. Meeshy sait que tu as déplacé cette conversation. »**
- Médias (D5), non E2EE : **« Copie chiffrée dans ton Kernel. L'original reste dans la conversation. »**
- Reprise : **« Si ton Kernel est détruit, le mot de passe de ton compte suffira pour reprendre cette conversation, après trois jours. Qui contrôle ton courriel ou ton numéro peut changer ce mot de passe. »**
- Sauvegardes : **« Une sauvegarde de ton téléphone faite avant aujourd'hui peut encore contenir ces messages. »**
- iPhone : **« Les anciens appels de cette conversation restent dans les Récents de l'iPhone. Efface-les dans l'app Téléphone. »**

Les phrases s'affichent dans la confirmation du déplacement, celles qui s'appliquent seulement ; les autres vont dans l'aide du Kernel.

Jamais « sécurisée », « protégée » ou « secrète » pour une conversation en clair. Aucune pastille de chiffrement empruntée au Kernel.

**Proposer l'E2EE ?** Oui, par un lien discret dans la fiche, jamais dans le geste de déplacement et jamais automatiquement. L'E2EE est irréversible (#12949), se voit chez les autres, et ne rechiffre pas le passé.

### D5. Les médias aussitôt dans le Kernel

Deux étages, pour tenir « immédiatement » sans attendre #25158 :

1. **Vue immédiate.** Dès le déplacement, les médias de la conversation se lisent dans les dossiers du Kernel, par sa session, sans copie. L'historique y est aussi. Rien n'est dans la galerie Meeshy ni la pellicule.
2. **Copie scellée.** Tout média nouveau est copié dans sa catégorie. Avant #25158, au prochain passage dans le Kernel ouvert ; après, dès réception, sans code.

**« Une seule fois ».** `clientItemId = HMAC-SHA256(dedupKey, attachmentId)`, avec `dedupKey = HKDF(MK, info "kernel-dedup")`. Un simple condensat laisserait le serveur relier l'élément au média.

**La copie automatique pose aussi la marque** `object: "media:<empreinte>"` (§ 3, #26485). Sans elle, cette copie ne pourrait jamais partir, et elle doublerait une garde à la main. L'identifiant ci-dessus ne remplace pas la marque : il empêche deux appareils de copier deux fois le même média, la marque reconnaît la même photo gardée à la main. C'est la seule exception au refus d'un `clientItemId` déterministe (décision #26485) : il dérive d'une clé secrète, et un envoi interrompu ne se reprend que si l'enveloppe s'ouvre sur la clé en mémoire.

La clé d'un élément reste **aléatoire** ; deux appareils n'ont donc pas la même pour un même média. `KernelFeed.kt:32-36` interdit déjà de reprendre un identifiant sous une clé neuve, et le serveur rend l'élément existant (`KernelVaultService.ts:775`). Règle :
1. `POST /me/kernel/items` rend en plus `wrappedDek` de l'élément en place (champ ajouté).
2. `COMMITTED` : rien à envoyer, la copie du premier appareil est lisible par tous.
3. `PENDING` et l'enveloppe s'ouvre sur **ma** clé en mémoire : je reprends mon envoi.
4. `PENDING` sous une autre clé : **je n'écris aucune part**. J'attends ; le balayage libère l'identifiant et je recommence alors. Il compte aujourd'hui 24 h depuis la **création** (`sweep()`) ; le lot 0 le fait compter depuis la dernière part reçue, pour ne pas couper un envoi lent. La vue immédiate sert le média entre-temps.
5. Serveur qui ne rend pas `wrappedDek` : pas de copie automatique.

**Un média supprimé du Kernel ne revient pas.** L'identifiant étant déterministe, la copie automatique le redéposerait. Supprimer une copie automatique garde donc sa ligne en état `REMOVED`, sans fichier, sans manifeste ni clé : un nouveau dépôt du même identifiant reçoit `REMOVED` et s'arrête. Garder ce média à la main reste possible, sous un identifiant aléatoire. Le serveur sait déjà qu'il y a eu suppression ; il n'apprend rien de plus.

Dériver la clé de l'élément du média aurait évité l'attente, mais deux appareils auraient pu mêler deux encodages du même média sous une même clé. Écarté.

**Honnêteté.** Dans une conversation non E2EE, le serveur garde l'original en clair, et le moment et la taille du dépôt lui permettent de deviner le lien.

**Avant #25158.** Reçu verrouillé, puis supprimé par l'auteur avant la prochaine ouverture : la copie n'aura pas eu lieu. #26058 ne se ferme donc pas avant #25158.

**Où vit le clair.** Pour une conversation déplacée : en mémoire seulement, effacé avec les clés. Pas de base locale, pas de cache disque, pas d'enregistrement automatique (`ReceivedMediaAutoSaver.swift`, `PushedMediaAutoSaveQueue.swift`), pas de pré-enregistrement par l'extension. Le déplacement purge ce qui existe. Aujourd'hui, la base et les caches sont seulement protégés par le système, lisibles après le premier déverrouillage du téléphone (`AppDatabase.swift:143`).
**Ce qu'on perd.** L'ouverture demande le réseau. Une purge logique ne garantit pas l'effacement physique des blocs, ni des sauvegardes du téléphone déjà faites.

**Exigences pour #25158.**
- HPKE (RFC 9180), mode base, X25519 / HKDF-SHA256 / AES-256-GCM, par une bibliothèque revue. CryptoKit ne l'offre qu'à partir d'iOS 17 et l'app vise iOS 16 : examiner libsignal [supposé].
- **Substitution de clé.** Un serveur malveillant peut servir *sa* clé de dépôt et lire tout ce qui se dépose. La clé publique doit donc être authentifiée sous MK et **épinglée sur l'appareil à une ouverture**. Un appareil qui n'a jamais ouvert le Kernel demande le code une fois.
- Le mode base n'authentifie pas le déposant : le serveur peut fabriquer un faux dépôt. L'élément se dit « déposé sans code ».

### D6. Destruction du coffre

**Défaut : la conversation reste cachée, en attente.** La faire réapparaître donnerait à qui tape dix mauvais codes exactement ce qu'il cherche. La supprimer le laisserait détruire des échanges.

- Le marqueur porte l'époque du coffre. Après destruction, aucune session ne correspond : plus rien ne s'ouvre, les notifications restent neutres.
- **Un marqueur d'une autre époque ne change QUE par `reclaim/finish`.** `PUT` et `DELETE /me/kernel/conversations/:id`, même avec une session valide du **nouveau** coffre, y répondent comme à un non-membre et n'écrivent rien : sans cela, dix codes faux, un coffre neuf et un `PUT` suffiraient à sauter les trois jours. L'écriture porte la condition sur l'époque dans son filtre, pas dans une lecture préalable. Quitter puis rejoindre la conversation n'y change rien. Seule exception, la suppression du compte.
- **Destruction volontaire, coffre ouvert** : trois choix, sans attente, avec « laisser cachées » par défaut, « remettre dans les Chats », « supprimer pour moi ».
- **Le lien de courriel** suit le défaut. **Supprimer le compte** efface aussi les marqueurs (`eraseKernelOf.ts`).
- **Courriel E5** : « Des conversations restent cachées. Reprends-les avec le mot de passe de ton compte. » Ni nom, ni nombre.
- **E2EE** : le serveur rend les enveloppes, pas ce que l'appareil avait déchiffré. Cet historique peut être **perdu**. La confirmation du déplacement le dit avant.

**La règle, en clair** (choix par défaut du 2026-12-23, accepté par le porteur ; révision 3, après deux audits) :

1. Une conversation déplacée porte l'époque du Kernel qui l'a cachée.
2. Kernel détruit, elle reste cachée. Un `PUT` ou un `DELETE` venu d'un Kernel plus récent répond comme à un non-membre et n'écrit rien.
3. Seule la reprise la libère : mot de passe du compte, sur un appareil connecté depuis 72 h au moins.
4. La reprise attend 3 jours, s'annonce deux fois, par un contact vérifié et sur tous les appareils, et s'annule d'un toucher.
5. Après un changement de mot de passe, de courriel ou de numéro, la demande est refusée 7 jours.
6. À l'échéance, **toutes** les conditions sont revérifiées, puis les conversations vont dans le nouveau Kernel ou dans les Chats, au choix.
7. Une demande ne vaut que pour les Kernels déjà détruits quand elle a été faite, et elle expire 7 jours après son échéance.

**Le délai réel dépend de ce que tient l'attaquant** :

| Il tient | Délai, si personne n'annule |
|---|---|
| un téléphone déverrouillé, connecté depuis 72 h, et le mot de passe | 3 jours |
| le mot de passe seul, donc un nouvel appareil | 6 jours |
| le courriel ou le numéro, donc une réinitialisation | 10 jours |

Écartés : ne jamais rien rendre (plus sûr, mais la perte est définitive) ; rendre aussitôt (le mot de passe du compte remplacerait le code).

**« D'une autre époque », une seule loi.** L'époque ne monte qu'à la **recréation** (`KernelVaultService.ts:358`), pas à la destruction. Un marqueur attend donc sa reprise quand :

- coffre `ACTIVE` : `vaultEpoch < epoch` ;
- coffre `DESTROYING` ou `DESTROYED` : `vaultEpoch <= epoch` ;
- coffre absent ou état inconnu : rien ne se libère.

Un coffre créé alors que des marqueurs existent prend **la plus haute époque des marqueurs + 1**, et l'anomalie se journalise : `startSetup` crée aujourd'hui à l'époque 1 (`KernelVaultService.ts:354`), et un vieux marqueur s'ouvrirait avec le code neuf. La purge du compte efface demande et marqueurs **avant** le coffre.

Une fonction la porte. `holdsConversations`, `PUT`, `DELETE`, la demande et sa fin l'appellent toutes ; aucune ne compare d'époque elle-même.

**La demande** (`POST …/reclaim`). Le mot de passe se vérifie **avant** toute autre réponse : sinon le refus daté dirait à n'importe qui quand il a changé. Puis, toutes exigées : session de 72 h au moins ; aucun changement de mot de passe ou de contact depuis 7 jours ; au moins un marqueur en attente ; un courriel ou un numéro **vérifié** ; 24 h depuis la demande précédente, même annulée. Pendant une demande vivante, la route rend sa date : elle ne la remplace ni ne la relance. Seule une ligne close ou expirée se remplace, par écriture conditionnelle, pour que deux demandes simultanées n'en fassent qu'une. Elle retient `throughEpoch`, la plus haute époque en attente à cet instant.

**L'attente.** Une alerte part aussitôt, une seconde quand il reste 24 h avant l'échéance prévue, jamais plus tôt : deux alertes coup sur coup n'en feraient qu'une. Elles ignorent les préférences de notification, partent sur chaque appareil et vers les contacts vérifiés, restent neutres sur l'écran verrouillé, et nomment dans l'app l'appareil demandeur en proposant de le fermer.

- **Seul un contact vérifié fait preuve** : le courriel vérifié s'il existe, sinon le numéro vérifié. Les notifications partent partout mais ne prouvent rien : l'appareil du voleur accepterait sa propre alerte. Si le courriel vérifié existe et que l'envoi échoue, la reprise attend, sans se rabattre sur un autre canal. Sans contact vérifié, la demande est refusée et l'app dit d'en ajouter un, ce qui relance les 7 jours. « Envoyé » veut dire accepté par le fournisseur, pas lu. Le `sendAlert` actuel avale ses erreurs (`kernel-effects.ts:85`) : ce lot utilise un envoi qui rend son résultat.
- **Annuler ne demande rien** : un toucher depuis n'importe quel appareil connecté. Le lien du courriel ouvre une page ; seul un geste sur cette page annule, car un filtre de messagerie suit les liens. Le jeton se dérive par HMAC-SHA-256 sous une clé réservée à cet usage, sur « usage, compte, identifiant de la demande, `requestedAt` ». Il voyage dans le fragment de l'adresse, se compare à temps constant, et la demande doit être encore ouverte au moment du geste. Ainsi chaque alerte porte un lien valable, et tous meurent avec la demande.
- Un tiers connecté peut donc annuler sans fin. C'est accepté : la conversation reste cachée, jamais révélée, et une session de 72 h ferme la sienne sans changer de mot de passe.
- **Une session fermée après la demande relance l'attente**, quelle qu'elle soit : éviction par la limite de 10 (`SessionService.ts`, `enforceSessionLimit`), fermeture à distance ou déconnexion volontaire, car un téléphone pris peut se déconnecter lui-même. Seule la raison exacte `expired` ne compte pas : une raison absente ou inconnue relance. La relance ne s'écrit nulle part : elle se **déduit** du plus récent `UserSession.invalidatedAt`, posé aujourd'hui par toutes les fermetures. Un cliquet garde cet invariant sur toute écriture ou suppression future de `UserSession`. Un témoin vérifie que les sessions fermées se gardent plus longtemps qu'une demande ne vit.
- **Toute destruction du Kernel annule la demande**, dans la même transaction.

**La fin** (`POST …/reclaim/finish`). Mot de passe, puis **toutes** les conditions de la demande rejouées avec les valeurs du moment, plus :

- échéance atteinte et demande ni annulée, ni expirée ;
- aucun changement de mot de passe ou de contact **postérieur** à la demande, par comparaison de dates et pas seulement parce qu'un autre chemin l'aurait annulée ;
- preuve d'envoi des deux alertes, **par comparaison** : la première postérieure à la demande et à la dernière relance, la seconde postérieure à la première et vieille de 24 h au moins. La preuve porte l'instant où l'envoi a **commencé** et ne s'écrit que si la ligne a toujours le même `requestedAt` et n'est pas close : un envoi parti avant une relance ou une nouvelle demande ne prouve rien pour elle. Une tâche planifiée arrêtée retarde la reprise, elle ne la laisse pas passer.

Le nombre de conversations n'apparaît qu'après ces contrôles. La demande se consomme et les marqueurs se libèrent dans **une transaction** : la consommation est conditionnelle et doit toucher exactement une ligne, la libération se limite à `vaultEpoch <= throughEpoch` **et** à la loi ci-dessus. Double fin ou annulation simultanée : un seul gagne. Un changement de mot de passe simultané écrit une autre ligne et ne se heurte pas à la fin : `credentialsChangedAt` et les sessions se lisent dans la transaction, après la vérification du mot de passe, et une fin qui passe juste avant lui vaut une fin faite un instant plus tôt, ce qui est accepté. L'attente est la même vers un nouveau Kernel ou vers les Chats, car un intrus peut aussi créer un Kernel.

**Changer une durée ne demande aucune migration.** Les durées (72 h, 7 jours, 3 jours, 24 h, expiration) sont des constantes du serveur, déclarées en un seul endroit. La base garde des **faits**, jamais une durée. L'échéance se calcule à chaque lecture : la plus tardive de « demande, ou dernière relance, + attente en vigueur », de « seconde alerte + 24 h » et de `announcedFor`, qui ne fait que croître. L'expiration de 7 jours ne court qu'une fois la seconde alerte prouvée, pour qu'une tâche en panne ne tue pas la demande ; aucune demande ne vit plus de 30 jours depuis `requestedAt`, relances comprises.

- Raccourcir l'attente n'avance pas la date annoncée pour **cette** demande. Une demande refaite ensuite prend la nouvelle durée, et la date de fin des 7 jours n'est pas une promesse : elle se recalcule.
- Allonger l'attente vaut pour les demandes en cours. La tâche qui envoie les alertes en envoie une nouvelle et note la nouvelle date avec cet envoi.
- Les apps affichent la date reçue et n'en calculent aucune.

**Une date absente, invalide ou future refuse**, jamais « jamais changé ». `lastPasswordChange` ne suffit pas : il reçoit une valeur à la création du compte et plusieurs chemins l'oublient. Le fait est un champ neuf, `credentialsChangedAt`, sans valeur par défaut ; absent, il vaut la date de mise en service de la règle. Si `lastPasswordChange` est plus récent, c'est lui qui compte : une passerelle ancienne peut encore tourner pendant un déploiement ou un retour arrière. Tout le monde attend donc 7 jours après la mise en ligne, sans migration.

**Préalable du lot 4d.** Chaque écriture de `password`, `email` ou `phoneNumber` pose `credentialsChangedAt` dans la **même** mise à jour. Un cliquet inventorie ces écritures ; chacune déclare qu'elle la pose, ou pourquoi elle en est dispensée. À qualifier : `contact-change.ts`, `contact-changes.ts`, `user-management.service.ts` (administration), `PhonePasswordResetService.ts`, `PhoneTransferService.ts` (le numéro peut partir vers un autre compte), `email-claim.ts`, `email-proof.service.ts`, `PasswordResetService.ts`. Un changement de contact prévient aussi l'**ancienne** adresse.

**Témoins exigés** : demande mûre, coffre neuf, nouvelle destruction ; coffre détruit jamais recréé ; coffre actif de même époque ; fin depuis une session neuve ; réinitialisation simultanée ; double fin ; date absente ; alerte non envoyée ; éviction pendant l'attente ; durée raccourcie puis demande refaite ; quitter puis rejoindre la conversation ; lien du courriel suivi sans geste ; alerte acceptée par la seule machine du demandeur ; courriel refusé mais notification acceptée ; relance, puis remplacement de la ligne, pendant un envoi ; annulation par le premier courriel après le second ; marqueurs sans coffre, puis création.

**Ce qu'on perd.** Après destruction, la protection tombe du code au compte : qui tient le mot de passe et empêche la personne de voir les alertes finit par passer, au plus tôt aux délais du tableau. Sur un téléphone pris déverrouillé, le courriel et les SMS sont aussi sous la main du voleur : seul un autre appareil protège. Un compte sans courriel ni numéro vérifié ne reprend rien avant d'en avoir ajouté un. Un compte sans mot de passe doit d'abord en poser un, ce qui relance les 7 jours.

### D7. Durée de l'accès quand on sort

- **Valeurs** : Immédiatement (défaut), 1 minute, 5 minutes. Rien au-delà ; toute valeur inconnue vaut « immédiatement ».
- **Portée** : toute sortie vers le reste de Meeshy, app au premier plan. Le délai court une fois et ne se prolonge pas en restant dehors. Horloge monotone : changer l'heure n'allonge rien.
- **Pendant le délai** : MK est effacée (précédent `narrowKeys`, `KernelVaultModel.swift:455`), restent les clés des dossiers qui héritent du code du Kernel, en mémoire. Jamais dans le trousseau ni sur le disque. Une capsule « Kernel encore ouvert · Fermer » reste visible. Changer un réglage redemande le code.
- **Un dossier à code propre garde sa règle, plus courte.** Sa minute (`KernelPanelLock.swift:9`, `:155-159`) court depuis qu'on l'a quitté et continue hors du Kernel. Il se ferme au **premier** des deux termes : sa minute ou le délai de sortie. Sortir du Kernel vaut quitter le dossier ouvert. Un délai de 5 minutes ne le garde donc jamais 5 minutes, et « Immédiatement » le ferme aussitôt.
- **Ferme toujours aussitôt** : arrière-plan, écran verrouillé, `kernel:state`, déconnexion, changement de compte, arrêt de l'app.
- **Réglage** : par appareil, dans le trousseau, modifiable coffre ouvert après saisie du code. Pas synchronisé : un serveur ne doit pas pouvoir l'allonger.

**Un état à créer : « ouvert sans MK ».** Aujourd'hui, « ouvert » se lit `masterKey != nil && sessionToken != nil` (`KernelVaultModel.swift:151`) : dès que MK est effacée, la première relecture d'état afficherait le coffre fermé, avec des clés encore en mémoire. Le lot 2 ajoute un état explicite, `reduced`, qui tient des clés de dossier et une session, permet de lire et de garder dans ces dossiers, et refuse tout ce qui demande MK (réglages, codes, nouveau dossier). Android de même.

**Ce qu'on perd.** À 5 minutes, qui prend le téléphone déverrouillé entre sans code. Cela amende le § 16 de la conception du Kernel, qui avait retiré tout délai.

### D8. Hors ligne, plusieurs appareils, plantage, groupe, quota

- **Hors ligne.** Le Kernel ne s'ouvre pas (conception § 5.4). Garder ou déplacer est refusé avec une phrase claire, jamais mis en file en clair. Après #25158, la file ne contient que du scellé.
- **Plusieurs appareils.** Un appareil **verrouillé ne reçoit pas** la liste de ce qui est caché : il reçoit des retraits, par les pierres tombales existantes. Un événement neuf porte la suite ; ne pas ajouter de raison à `kernel:state`, que tout ancien client traite en verrouillant (`KernelPanelLock.swift:122`).
- **Plantage pendant une garde.** Tant que l'app vit, la reprise est idempotente (D2). Après un arrêt, le dépôt `PENDING` est balayé par le serveur en 24 h (si `sweep()` tourne, #21490). Aucun ménage côté app.
- **Plantage pendant un déplacement.** Un journal local « purge due » s'écrit avant la requête. Au démarrage, on relit l'état et on finit la purge.
- **Groupe.** Le marqueur ne concerne que celui qui déplace. Mentions, arrivées et changements de rôle deviennent neutres. Exclu puis réinvité : elle reste cachée.
- **Tête-à-tête.** Voir D3 : une réponse uniforme, jamais un second tête-à-tête.
- **Accusé « distribué ».** Un appareil qui ne reçoit plus rien n'accuse plus : les autres verraient une différence. Le serveur le pose lui-même là où il l'aurait posé avant le déplacement.
- **Quota.** #21490 passe avant D5. Quota plein : la vue immédiate continue, la copie s'arrête et le dit. Garder un message est refusé **avant** l'envoi.

### D9. Communauté : un signet, comme une publication

**Choix.** Même principe que D10 : on scelle le lien (identifiant, date de garde), rien d'autre. Nom, image et description se lisent en direct sous les droits du lecteur. La communauté reste visible ; chacun de ses salons où l'on est peut être déplacé comme une conversation.

**Raison.** Copier un nom et une image vieillirait mal et contredirait « un book page privé ». Déplacer une communauté entière promettrait plus que ce qui serait fermé.
**Ce qu'on perd.** Communauté désactivée ou accès perdu : le serveur répond exactement pareil, exprès (#21978). La carte dit « Communauté indisponible », sans pouvoir rappeler son nom.

### D10. Publications : des signets, aucune copie

Décision du porteur, 2026-12-23 : **« il faut garder juste les liens des publications dans kernel […] C'est comme un book page privée et non recopie de contenu ... La seule recopie c'est pour les messages ET leur media! »** Elle remplace le tableau « ce qui se garde ».

**Ce qui se scelle.** Identifiant, genre de publication, date de garde. La même règle pour toutes, les miennes comprises : ni texte, ni auteur, ni traduction, ni média, ni vignette, ni scène.

**Ce qui se voit.** Une liste de cartes. Chaque carte lit la publication par `GET /posts/:postId`, comme n'importe quel écran, et seulement quand elle arrive à l'écran.

| Réponse | La carte dit |
|---|---|
| Servie, et encore ouverte pour moi | son contenu, dans la langue du lecteur ; un toucher l'ouvre là où elle vit, selon la règle du retour à la conversation (#26056) |
| `404` avec `code: POST_DELETED` | « Publication supprimée », sans lien ; elle peut se retirer |
| Servie, `expiresAt` passé, pas la mienne, `referenceAccess: granted` (on m'y a nommé) | ni contenu dessiné, ni média chargé ; « Ouvrir » mène à l'écran habituel |
| Servie, `expiresAt` passé, pas la mienne, tout autre cas | « Publication indisponible » ; ni contenu dessiné, ni média chargé |
| Tout autre `403` ou `404` | « Publication indisponible » ; elle peut se retirer |
| Pas de réseau, délai dépassé, `5xx`, `429`, réponse illisible | « Impossible de charger », avec « Réessayer ». **Jamais** « supprimée » ni « indisponible » |
| `401` | le compte se reconnecte ; la carte ne conclut rien |

Aucun signet ne se retire à cause d'une réponse, quelle qu'elle soit. Seul un signet en trop, vers la même publication, part tout seul (« Garder deux fois », ci-dessous).

**Une story ou une humeur échue.** Le serveur ne détruit plus les stories et la route de détail rend encore une story échue à un compte connecté : c'est l'app qui ferme, d'après `expiresAt`, sinon le signet deviendrait un accès permanent. Ma propre story échue reste lisible, comme dans mes archives. Une personne nommée dedans a une fenêtre de 24 h, ouverte par sa première **vue** (`referenceAccess.ts`). Une carte ne compte aucune vue : dessiner le contenu le laisserait lisible sans fin. Elle propose donc « Ouvrir », et c'est l'écran habituel qui compte la vue. L'échéance se revérifie à chaque affichage, pas seulement à la réception. Que la route serve ces stories à un autre client est un sujet antérieur, à traiter à part.

**Un ajout au serveur est nécessaire.** Aujourd'hui une publication supprimée, inconnue ou interdite rend le même `404 POST_NOT_FOUND` (`routes/posts/core.ts:582`) : l'app ne pourrait pas dire « supprimée » sans l'inventer. Le statut reste `404` ; le code devient `POST_DELETED` **seulement si le lecteur pourrait la lire si elle n'était pas supprimée**, par le même filtre d'audience et les mêmes blocages, jugés à l'état **actuel**. Il faut aussi qu'elle n'ait pas été échue au moment de sa suppression (`expiresAt` absent, ou postérieur à `deletedAt`) : le balayage horaire pose le même `deletedAt` sur les humeurs échues (`ExpiredStoriesCleanupService.ts`), que personne n'a supprimées. Qui n'y accédait que par une mention reçoit `POST_NOT_FOUND`. Le code se calcule dans la seule route de détail ; `getPostById` garde son `null` pour ses autres appelants. Les autres reçoivent la réponse d'aujourd'hui, à l'octet près : le code neuf ne dit ni un blocage, ni une audience restreinte, ni l'existence d'une publication qu'on ne pouvait pas lire. Résidu : pour une publication publique, tout compte qui en connaît l'identifiant apprend qu'elle a existé. Un visiteur sans compte ne le reçoit jamais. Un ancien serveur ne l'envoie pas : la carte dit « indisponible ».

**Le serveur ne sait pas que c'est un signet.** Aucun en-tête du Kernel, aucun paramètre, aucune route groupée, aucune vue comptée par l'affichage d'une carte, et aucun lien avec les favoris du compte (`/posts/bookmarks`), qu'il connaît. **Résidu à dire** : il voit une ouverture du Kernel, puis des lectures de publications et des téléchargements de leurs médias par ce compte. Il peut le deviner.

**Rien sur l'appareil.** La réponse et les images d'une carte restent en mémoire et partent avec les clés : ni base locale, ni cache d'images, ni cache HTTP. Sinon, un téléphone verrouillé garderait la liste des publications retenues. L'écran complet d'une publication, lui, vit hors du Kernel et laisse ses traces habituelles.

**Ce que cela retire.** Aujourd'hui « Ajouter au Kernel », sur une publication, copie ses médias (`KernelKeepPublication.swift`, `StoryKernelKeep`), avec le choix « toute la publication ou ce média ». L'action pose désormais un signet et ce choix disparaît, sur l'onglet Meeshy aussi. Les médias déjà rangés restent où ils sont. La règle « ces fichiers peuvent-ils sortir ? » n'a plus d'objet ici et ne se porte pas sur Android.

**Garder deux fois.** La liste ouverte connaît déjà le lien : l'app dit « Déjà dans ton Kernel ». Une story, un réel, une humeur et une publication de même `postId` sont le même objet. Sans code, ou depuis deux appareils au même instant, un doublon peut naître : s'il porte la marque, il part à une ouverture suivante, selon la règle de D2, « Un objet, une copie ».
**Refus.** Une publication pas encore envoyée n'a pas de lien : l'action est absente.
**Ce qu'on perd.** Rien ne survit à la suppression de l'original, même de la mienne. Une story d'ami ne s'ouvre plus après son expiration. L'écran de garde le dit : « Un lien privé, pas une copie. »

## 3. Formats

Spécifications suivies : OPAQUE RFC 9807 (ouverture, inchangée) ; HKDF RFC 5869 ; AES-256-GCM NIST SP 800-38D ; HPKE RFC 9180 (#25158 seulement). La hiérarchie `code → MK → CK → DEK` et `KernelCrypto` v1 ne changent pas. Aucune primitive nouvelle.

**Clé du dossier.** `CK_KEPT`, 256 bits, tirée sur l'appareil, scellée sous MK avec l'AAD existante `ck:KEPT:v1` (`KernelCrypto.swift:77`).

**Élément gardé.** Un manifeste et un contenu, sous une seule DEK aléatoire, avec les AAD existantes `manifest:v1`, `seg:<rang>:<dernier>:v1` et `dek:<clientItemId>:v1`.

**Manifeste** (`KernelManifest`, trois champs ajoutés, facultatifs) :

```
name      : "kept"                 constante ; le champ est obligatoire dans les types livrés, le vrai texte est dans le corps
mimeType  : "application/vnd.meeshy.kept"
plainSize : taille du contenu BOURRÉ, en octets
addedAt   : obligatoire, secondes depuis 2001-01-01 (Foundation), comme aujourd'hui
kept      : { v: 1, kind: "message" | "post" | "community", body: { ... } }
pad       : espaces, pour que le JSON tombe sur 8, 16 … 1 024 Kio
object    : "message:<messageId>" | "post:<postId>" | "community:<communityId>" | "media:<empreinte>"
```

**La marque `object`** (#26485) vaut pour les éléments gardés et pour les médias. Elle ne figure que dans le manifeste scellé, et `kept.v` reste à 1.
- **Mal typée, elle vaut absente pour la lecture** : l'élément reste lisible. Swift doit donc la décoder sans échouer. Pour la loi, elle est « douteuse » : sa ligne ne part jamais, et ne fait partir une copie marquée sans code que si elle-même fut ajoutée avec code (D2).
- L'identité d'un élément gardé se lit dans `body.ref`, jamais dans la marque. Celle d'un média est l'empreinte recalculée, sinon la marque.
- Un média sans nom, type, taille ou date valide, dont un champ facultatif est mal typé, ou dont la taille contredit le nombre de parts, est illisible : il n'a pas d'objet, et aucune copie ne lui cède. Ses entiers s'écrivent en chiffres seuls : Android refuse `10.0`.
- Un `pad` qui n'est pas un texte, ou un nombre trop grand ou trop petit pour un double (`1e400`, `1e-400`), plus de 64 niveaux imbriqués ou un octet UTF-8 invalide (décodage strict) : aucun objet non plus. Un appareil lirait l'élément, un autre non.
- L'empreinte d'un média : SHA-256 de la suite des SHA-256 de ses parts en clair de 7 Mio, en base64url sans remplissage.
- Le bourrage la compte. Si elle seule faisait dépasser 1 Mio, elle s'omet : l'élément se garde sans marque.

**Corps d'un message** (`kept.body`) ; `?` = absent plutôt que nul :

```
{ keptAt, sentAt, editedAt?, messageType,
  text?:   { content, language, translations: [{ language, text }] },
  author:  { displayName, userId?, username?, isGuest?, avatar? },
  pieces:  [{ role: "original" | "translatedAudio", offset, size,
              of?,                          // obligatoire si role = "translatedAudio"
              mimeType, name?, language?, width?, height?, durationMs?, preview?,
              title?, alt?: T, caption?: T, transcript?: T }],
  sticker?:  { ref?, emoji?, alt? },
  place?:    { latitude, longitude, name?, address?, category? },
  poll?:     { question, options: [{ text, votes?, mine }], closedAt? },
  quote?:    { kind: "message", author?, sentAt?, text?, withheld? }
           | { kind: "story" | "mood", author?, emoji? },
  forward?:  { author? },
  ref:       { conversationId, messageId, conversationTitle?, conversationType?, wasE2EE } }

T = { text, language?, translations?: [{ language, text }] }
```

**Contenu** : octets des pièces dans l'ordre de `pieces`, chacune de `offset` à `offset + size` (**taille réelle**), puis des zéros jusqu'au palier.

- **Pièces bout à bout.** `offset` et `size` sont des entiers ; la première pièce commence à 0, chaque suivante exactement à la fin de la précédente, `size` vaut 1 au moins, l'addition est contrôlée (2^53 − 1 au plus), et la fin de la dernière ne dépasse pas `plainSize`. Trou, chevauchement, valeur négative, dépassement : « Élément illisible », pour l'élément entier. Un fichier vide ne se garde pas.
- **`of`** : le rang, dans `pieces`, du vocal que cette piste traduit. Obligatoire pour `translatedAudio` ; il désigne une pièce `original`, jamais elle-même. Absent ou faux : « Élément illisible » — associer au hasard ferait parler le mauvais vocal.
- **`sticker.ref`** est `StickerRef` (`packages/shared/types/sticker-ref.ts`), lue par `readStickerRef` et ses miroirs. Une référence inconnue ou refusée vaut absente ; l'emoji ou le texte reste.
- **`partCount` servi** doit valoir le nombre de parts que donne `plainSize` (parts de 7 Mio en clair) ; sinon « Élément illisible », avant tout téléchargement.
- **Paliers.** 4 Kio sans pièce. Avec pièces : le plus petit nombre de la forme 2^n × (4, 5, 6 ou 7) / 4, à partir de 64 Kio, qui contient tout. Surcoût maximal 25 %. Le plafond actuel, 3,5 Gio, est lui-même un palier. `plainSize`, `partCount` et `cipherSize` se calculent tous sur la taille bourrée.
- **`keptAt`, `sentAt`, `editedAt`** : ISO 8601 UTC, en millisecondes. `addedAt` garde sa forme, parce que les types livrés sur iOS et Android l'exigent (`KernelCrypto.swift:237`, `KernelManifest.kt:43`).
- **`name`** : le nom d'origine du fichier (`originalName`), sans chemin, 255 caractères au plus ; sert à l'affichage et au partage, jamais à composer un chemin sur le disque.
- **`quote.author`, `forward.author`** : le nom affiché, un texte. **`quote.text`** : le texte que la personne voyait.
- **`avatar`, `preview`** : JPEG en base64 **STANDARD** (RFC 4648 § 4, avec bourrage), comme `thumbnail` aujourd'hui, et non base64url, 96 et 256 px au plus. Quatre `preview` au plus ; au-delà, la pièce se dessine à l'ouverture.
- **Borne** : 1 Mio de JSON bourré, soit 1 398 139 octets pour la chaîne `encryptedManifest` reçue. Le serveur borne **cette chaîne, en octets**. Au-delà, l'app refuse la garde avant tout envoi et le dit. Un message porte jusqu'à 199 pièces (`types/attachment.ts:530`), chacune avec ses légendes, transcriptions et traductions : la borne peut être atteinte sans long vocal. L'app retire d'abord les `preview`, puis refuse ; elle ne tronque jamais un texte.
- `post` et `community` n'entrent dans le contrat partagé qu'au lot 3 ; jusque-là, un client du lot 1 répond « version plus récente ».
- `post` : `{ keptAt, ref: { postId, type } }`. `community` : `{ keptAt, ref: { communityId } }`. Rien d'autre : un champ de contenu présent se jette à la lecture et ne s'écrit jamais. `type` se lit en texte brut. Contenu : 4 Kio de zéros. Manifeste : 8 Kio, le plancher de **tous** les éléments gardés, messages compris. Un signet a donc la taille du plus petit message. Le plancher était de 4 Kio dans la première rédaction de #26055 : il change dans un commit à part de #26055, avant que ses écrans ne partent, dans le contrat, les deux clients et les vecteurs. Mesure du 2026-12-23, sur 53 corps d'exemple et 26 images réduites à 96 px, faute de vrais messages lisibles : environ 0,5 Kio sans portrait, 3 à 9 Kio avec. À 4 Kio, une ligne aurait donc désigné un signet ou un message sans portrait. Un élément déjà écrit à 4 Kio se lit toujours, le lecteur ne vérifiant pas le palier ; un témoin le garde.

**Lire une version qu'on ne connaît pas.** `v`, `kind`, `role`, `messageType`, `quote.kind` et `sticker.ref.kind` se décodent en **valeurs brutes**, jamais en énumération stricte. L'app lit d'abord `{ v, kind }`, puis le corps.

| Constat | Ce que l'app dit |
|---|---|
| Déchiffrement refusé (clé, manifeste ou part) | « Élément illisible » |
| Déchiffré, `v` plus grand ou `kind` inconnu | « Élément d'une version plus récente, mets Meeshy à jour » |
| Déchiffré, `v` connu, corps mal formé | « Élément illisible », et une trace sans contenu |
| `role` inconnu | la pièce s'affiche comme un fichier |
| `quote.kind` inconnu | « message cité non gardé » |
| `messageType` inconnu | le texte et les pièces s'affichent |
| Champ inconnu | ignoré ; rien n'est perdu, un élément gardé n'est jamais réécrit |

`v` ne monte que si un ancien lecteur se tromperait ; un champ ajouté ne le change pas.

Schéma Zod dans `packages/shared/types/kernel-kept.ts`, vecteurs dans `packages/shared/fixtures/kernel-kept.vectors.json`, rejoués par Swift et Kotlin : un corps par ligne du tableau D2, plus **un `kind` inconnu, un `v: 2`, un champ inconnu, un `role` inconnu, un invité sans `userId`, une part altérée, deux vocaux avec leur piste traduite, un `of` absent ou faux, un trou, un chevauchement, une valeur négative, un dépassement, un `partCount` incohérent**, et chaque palier à sa borne, un octet avant et un octet après.

**Modèles ajoutés** :

```prisma
model KernelConversation {
  id             String   @id @default(auto()) @map("_id") @db.ObjectId
  userId         String   @db.ObjectId
  conversationId String   @db.ObjectId
  vaultEpoch     Int
  movedAt        DateTime @default(now())
  @@unique([userId, conversationId])
  @@index([userId, movedAt])
  @@index([conversationId])
}

model KernelReclaim {
  id          String    @id @default(auto()) @map("_id") @db.ObjectId
  userId      String    @unique @db.ObjectId
  requestedAt DateTime
  /// La plus haute époque en attente à la demande : rien de plus récent ne se libère.
  throughEpoch Int
  /// La dernière date dite à la personne, qui ne fait que croître. L'échéance se calcule (D6).
  announcedFor DateTime
  /// Instant où l'envoi a commencé, écrit seulement si un contact vérifié l'a accepté.
  firstAlertSentAt  DateTime?
  secondAlertSentAt DateTime?
  /// Annulée, finie, ou close par une destruction ; la ligne reste pour espacer deux demandes.
  endedAt     DateTime?
}
```

Annuler, finir ou détruire le Kernel pose `endedAt` ; une nouvelle demande remplace la ligne. `User` reçoit `credentialsChangedAt DateTime?`, sans valeur par défaut. Une relance ne touche pas la ligne : les preuves plus anciennes qu'elle ne comptent plus, et les deux alertes repartent. La suppression du compte efface la ligne à la purge.

Pour les pierres tombales, `movedAt` suffit. La sortie du Kernel efface la ligne et la conversation redevient neuve pour le delta. Les index se posent par une migration nommée, jamais par `db push`.

## 4. Contrat d'API

Toutes les routes exigent le compte ; **S** = session Kernel en plus. Erreurs au format `sendError`, jamais 401 pour un coffre.

| Route | Effet |
|---|---|
| `GET /me/kernel` | inchangé, plus `supportedFolders: ["KEPT"]` dans les trois états, et, Kernel actif, `folders: [{ folder: "KEPT", ready, itemCount }]` et `holdsConversations: true` si le coffre a été détruit et que des conversations attendent leur reprise ; jamais leur nombre, qui n'apparaît qu'à l'échéance (D6). `itemCount` : une ligne par élément gardé |
| `POST /me/kernel/setup/finish` | accepte `folders?` ; les quatre catégories restent seules obligatoires |
| `POST /me/kernel/unlock/finish` | plus `folders: [{ folder, wrappedKey }]` ; `categories` inchangé |
| `POST /me/kernel/folders` **S** | `{ folder, wrappedKey }`, crée si absent, rend **toujours** la clé en place. `wrappedKey` : 80 caractères base64url exactement. Sans clé `KEPT`, un dépôt dans `KEPT` est refusé |
| `POST` et `GET /me/kernel/items` **S** | acceptent `category: "KEPT"` ; manifeste borné à 1 Mio de JSON scellé ; `413 KERNEL_QUOTA_EXCEEDED` avec #21490. `POST` rend en plus `wrappedDek`, jamais le manifeste (1,4 Mo pour rien). Un `clientItemId` déjà pris dans un autre dossier est refusé, sans rien dire de l'élément. Une page `KEPT` s'arrête aussi à 2 Mio de manifestes, une ligne au moins (16 Mio pour les quatre catégories, que les vignettes livrées n'atteignent pas) : le poids de chaque manifeste est stocké (`manifestBytes`), rien n'est lu pour être jeté |
| `GET /me/kernel/items/:id` **S** | une ligne, même forme que la liste |
| `PUT /me/kernel/conversations/:id` **S** | déplace ; idempotent dans la même époque ; marqueur d'une autre époque : réponse du non-membre ; exige d'en être membre ; `409 KERNEL_E2EE_NOT_YET` avant le lot 5 |
| `DELETE /me/kernel/conversations/:id` **S** | rend aux Chats ; même refus sur une autre époque |
| `GET /me/kernel/conversations` **S** | la liste, même forme que `GET /conversations` |
| `POST /me/kernel/conversations/reclaim` | ouvre la demande : mot de passe d'abord, puis conditions de D6 ; `{ availableAt }`, calculé à la lecture (D6), ou `403` avec la date ; mêmes limites d'essais que la connexion |
| `DELETE /me/kernel/conversations/reclaim` | annule ; compte connecté, ou jeton du courriel remis par un geste sur la page, jamais par un `GET` ; aucun mot de passe |
| `POST /me/kernel/conversations/reclaim/finish` | à l'échéance : mot de passe et **toutes** les conditions de D6 rejouées, en une transaction ; `{ to: "kernel"\|"chats" }` ; `kernel` exige **S** |
| lectures et écritures existantes d'une conversation | avec `X-Kernel-Session` valide : servies ; sinon, la réponse que cette route donne à un non-membre |
| `POST /conversations`, tête-à-tête | réponse uniforme `409 KERNEL_OPEN_REQUIRED` (D3), même corps qu'un tête-à-tête caché existe ou non |

**Socket.** Au déplacement, toutes les sockets du compte quittent la salle. `kernel:watch` (client, avec la session) les y remet, jusqu'au verrouillage ou à l'expiration. `kernel:conversations-changed` (serveur → `user:<moi>`) ne porte aucun identifiant.

**Push.** Aucun type ni texte propre au Kernel : `kernel_activity` et une phrase à part auraient désigné ces notifications chez Apple, chez Google et sur l'écran verrouillé. On envoie la forme **déjà existante** d'un message sans aperçu : type `new_message`, titre « Meeshy », corps `push.private`, soit « Nouvelle notification » (`NotificationService.ts:1092`, `:1113` ; `notification-string-templates.ts:112`). Même type et même texte pour une réponse, une mention ou une réaction. On retire tout le reste : identifiants, auteur, type de message, régime, lien, média, catégorie d'actions.
**Résidus.** L'absence d'identifiant de conversation se voit chez Apple et Google. Sur un téléphone qui affiche les aperçus, une notification sans nom se remarque ; seul le réglage « sans aperçu » pour tout Meeshy l'efface, et l'aide le dit. Le comportement des clients livrés devant un `new_message` sans conversation est [supposé] : témoin exigé.

**`notification:new`.** L'événement socket porte la notification entière, titre et sous-titre compris, même quand les aperçus sont coupés (`NotificationService.ts:1040-1061`). Pour une conversation déplacée, il ne part pas, et aucune ligne `Notification` n'est écrite ; `kernel:conversations-changed` suffit.

**Une fonction, un cliquet, de chaque côté.** `kernelHiddenConversationIds(userId)` est le seul lecteur du marqueur. Un test inventorie toute lecture de `Participant` ou de `Conversation` faite pour un lecteur, et chacune déclare « filtre » ou « exemptée, parce que ». Une lecture nouvelle non déclarée est rouge.

**Côté apps.** Le serveur peut se tromper, et un cache peut dater. Sur iOS et Android, une seule porte (`visibleConversations`) sert les conversations à tout écran, extension, widget ou intention. Une garde de source inventorie les lecteurs directs des magasins de conversations, de messages et de notifications ; un lecteur neuf non déclaré est rouge. L'app écarte aussi toute charge dont la conversation n'est pas dans son magasin visible, au lieu de la recréer. Elle ne garde aucune liste des conversations cachées : l'absence suffit.

## 5. Surfaces à fermer

| Surface | Fermeture | Où [lu] |
|---|---|---|
| Liste, filtres, archives, catégories, épinglées, demandes | clause de périmètre | `list-viewer-scope.ts:42`, `core-list.ts:216-218` |
| Delta de liste et `/sync` | retrait par pierre tombale | `delta-tombstones.ts`, `routes/sync/conversations.ts:205`, `sync/membership.ts:57` |
| Détail, messages, fils, sondages, épinglés, accusés, statistiques, **envoi** | réponse du non-membre sans session (D3) | `routes/conversations/utils/access-control.ts` |
| Recherche de conversations, de messages, de pièces | exclusion | `routes/conversations/search.ts:151`, `routes/search/global-search.ts:86`, `routes/attachments/search.ts:252` |
| Ouvrir un tête-à-tête | réponse uniforme (D3) | `core-lifecycle.ts:273-293`, `:342-347` |
| Rejoindre par lien, déjà membre d'une conversation cachée | le serveur répond aujourd'hui « déjà membre » et rend la ligne : c'est un aveu. Même règle uniforme que D3, **pour tout lien**, avant de consommer une place : sans session, si le compte a une conversation déplacée et n'est pas membre visible, « Ouvre ton Kernel pour rejoindre ». Tant qu'un marqueur attend sa reprise, la réponse reste la même pour tout lien, **même avec un Kernel recréé et ouvert** : « déjà membre » y révélerait un groupe caché | `link-admission-registered.ts:69` |
| Partage, transfert, suggestions, mentions | exclusion serveur, puis magasins locaux | `ShareConversationStore.swift:23-29`, `utils/conversation-partners.ts:18`, `routes/mentions.ts:304` |
| Fiche d'une personne : médias partagés, « Écrire » | exclusion ; ouverture du Kernel | `services/relations/sharedMedia.ts:232` |
| Messages étoilés | exclusion ; les copies locales **en clair** sont purgées | `routes/me/starred-messages.ts`, `StarredMessagesStore.swift:12-43` |
| Widgets iOS, extension de partage | republication sans la conversation | `WidgetDataManager.swift:364`, `:443` |
| Siri, suggestions du système | ne plus donner l'intention ; supprimer les dons passés de la conversation | `NotificationService.swift:684-701`, `MeeshyAppIntents.swift` |
| Spotlight | aucune indexation trouvée ; un test le garde | recherche `CSSearchableIndex` |
| Badge, non-lus | exclue du compte ; signal dans le Kernel ouvert | `conversationUnreadBadge.ts:76-103` |
| Notifications : message, réponse, mention, réaction, membre, édition, appel manqué | forme « sans aperçu » du § 4 ; la mention ne perce pas ; marqueur illisible ⇒ neutre | `mutedRecipients.ts:41` (la règle de la sourdine ne convient pas), `NotificationService.ts` |
| Socket `notification:new`, et compteurs qui la suivent | non émis | `NotificationService.ts:1060`, `:3325` |
| Filtre de concentration iOS | la notification neutre ne dit pas « direct » ou « groupe » : elle passe si les deux sont permis, sinon elle se tait. Deviner le type le révélerait | `MeeshyFocusFilter.swift:20-54`, `UserNotificationPreferences+Filter.swift:38-44` |
| Rappeler après un appel manqué : bouton, demande de rappel, suggestions | absents ; l'appel manqué prend la forme neutre | `callBackPushFields.ts`, `CallBackRequest.swift`, `CallBackDialer.swift`, `MeeshyAppIntents.swift` |
| Statistiques du compte | un total **comparable à la liste visible** trahirait l'écart : le nombre de conversations exclut les cachées ; le nombre de messages envoyés, qui ne nomme rien, ne change pas | `routes/user-stats.ts:118-158` |
| Jeu : points, duos, défis de groupe, atlas, rappels de flamme | les points restent acquis ; rien ne nomme ni ne propose la conversation ou son groupe | `services/game/GroupChallengeService.ts`, `AtlasService.ts`, `DuoService.ts`, `StreakReminderPlan.swift` |
| Mes liens de partage et leurs statistiques | absents de mes listes sans session ; **ils restent actifs** pour les autres, et la confirmation du déplacement propose de les fermer | `routes/links/user.ts:78`, `:637`, `routes/links/stats.ts`, `routes/users/profile-link-stats.ts` |
| Bannières déjà livrées et centre de notifications | retrait au déplacement ; lignes `Notification` exclues | `ConversationLockManager.swift:69-71`, `visibleNotificationsWhere.ts` |
| Courriels, résumés | exclusion | à inventorier par le cliquet |
| Appel entrant | il **sonne**, « Appel Meeshy », sans nom ; décrocher ne demande pas le code, ouvrir le fil si | `CallIncomingRing.swift:344`, `:682`, `VoIPPushManager.swift:420` |
| Historique d'appels, Récents d'iOS | exclusion ; libellé neutre, car `includesCallsInRecents` vaut pour toute l'app ; les anciennes entrées des Récents **restent** | `callHistoryList.ts:45`, `CallKitProviderConfiguration.swift:23` |
| Activités en direct, Talkie, Bring, position, brouillons, messages programmés | exclusion ou libellé neutre | à inventorier |
| File hors ligne, salles socket | ni jointe ni mise en file sans session | `join-user-conversations.ts:81-101`, `drainAuthorization.ts:175` |
| Base locale, caches, enregistrement automatique | purge, puis mémoire seule | D5 |
| Web | disparaît ; la confirmation le dit ; lecture avec #21489 | |
| Android | mêmes retraits ; widgets, raccourcis dynamiques, cible de partage | `apps/android/app/.../widget/`, `.../shortcuts/` |
| Anciens clients | retrait par pierres tombales, réponse du non-membre, push neutre ; mais ils ne purgent peut-être pas tout leur disque [supposé] | |
| Administration | voit la conversation comme avant ; aucune route ne rend le marqueur ; l'accès direct à la base le montre | `routes/admin/users.ts:768` |
| Export des données | sans session : « n conversations dans ton Kernel, ouvre-le pour les exporter » ; avec : tout | `routes/me/export.ts:722` |
| Lien profond, ancien partage | demande le Kernel, sans titre | `Router.swift:679-704` |

Deux précédents iOS sont à étendre, pas à doubler : `ConversationLockGating` pour l'ouverture et `.conversationContentLocksDidChange` pour la republication. Le miroir en clair des identifiants, lui, ne doit pas porter le Kernel : le push étant neutre à la source, l'extension n'en a pas besoin.

## 6. Menaces

| Attaquant | Couvert | Pas couvert |
|---|---|---|
| **Serveur compromis** | copies de messages et de leurs médias ; quelles publications sont en signet, sauf à le deviner par les lectures (D10) ; code ; genre de ce qui est gardé ; taille exacte | messages d'une conversation non E2EE ; marqueur ; **nombre** d'éléments gardés, instants, palier de taille, présence de pièces. Dans une conversation non E2EE, un palier, un instant et le téléchargement de la pièce juste avant permettent de **deviner** quel message a été gardé : le bourrage gêne, il ne l'empêche pas. Refus de servir, effacement, retour à un ancien état du coffre |
| **Serveur malveillant qui remplace une clé** | clés de dossier (scellées sous MK) ; pièce échangée ou déplacée (même DEK, rang de chaque segment) | clé de dépôt de #25158 tant qu'elle n'est pas épinglée |
| **Téléphone volé, verrouillé** | clés effacées ; aucune liste des conversations cachées ; notification neutre | sauvegardes et blocs disque antérieurs au déplacement |
| **Téléphone pris déverrouillé** | Kernel fermé par défaut ; dix essais ne révèlent rien ; reprise lente et annoncée ; aucune réponse ne dit *quelle* conversation est cachée | la fenêtre de 1 ou 5 min si elle est réglée ; qu'il existe au moins une conversation déplacée ; une photo gardée dans un message, sous le seul code du Kernel même si Images a le sien |
| **Mot de passe du compte volé** | le Kernel reste fermé ; il peut le détruire, mais la reprise attend 3, 6 ou 10 jours selon ce qu'il tient (D6), s'annonce partout et s'annule d'un toucher | s'il tient aussi le courriel et le numéro et que personne ne voit l'alerte, il reprend les conversations déplacées. Jamais les copies |
| **Attaquant réseau** | contenus scellés, en plus de TLS | volume et moment |
| **Autre participant** | n'apprend rien du déplacement | garde sa copie, peut tout transmettre |
| **Client modifié** | | contourne le portillon des contenus éphémères, comme une photo de l'écran |

**Hors du modèle.** Coercition ; déni plausible (le Kernel existe et se voit) ; système d'exploitation compromis ; captures d'écran par un tiers ; Apple et Google, qui voient qu'une notification part ; opérateur détenant la base **et** la clé OPRF (conception § 5.4).

**Revues externes requises, non acquises.** Audit cryptographique tiers avant toute annonce publique de garantie, surtout pour #25158 et l'E2EE déplacée. Avis juridique sur la conservation d'un message supprimé par son auteur et sur le marqueur. L'audit de l'agent `auditeur-adversarial` ne remplace ni l'un ni l'autre.

## 7. Lots

Chaque lot part en TDD et se livre derrière la présence de son champ ou de sa route. « Audit » = `auditeur-adversarial` avant fusion.

| # | Lot, issue | Fichiers principaux | Témoins | Dépend de |
|---|---|---|---|---|
| **1** | **Garder un message**, #26055. 1a serveur, 1b iOS, 1c Android ; le web suit #21489. Audit | 1a : `KernelVaultService.ts`, `routes/me/kernel.ts`, `types/kernel-kept.ts`, vecteurs. 1b : `KernelCrypto.swift` (manifeste), `KernelService.swift`, `KernelVaultModel+Items.swift`, neufs `KernelKeptMessage.swift`, `KernelKeptViews.swift`, `KernelPlainSource.swift` (source composite, comme `KernelCrypto.kt:184`), `MessageMenuContext+Make.swift`. 1c : `core/kernel/.../KernelWire.kt`, `KernelManifest.kt`, `vault/` | décodage par les types **livrés** de la réponse du nouveau serveur ; coffre ancien ; course à la clé ; table D2 type par type ; KLIPY : aucun fichier dans le contenu ; vecteurs du § 3, genre et champ inconnus compris ; tailles stockées toutes sur un palier ; message supprimé, expiré ou flouté pendant l'envoi : rien de validé ; nouvel essai : mêmes octets en clair ; plus de 2 000 messages tous atteints ; part absente ou 404 : rien d'effacé ; copie lisible, source supprimée ; aucun octet clair dans la base, Redis, les journaux ni le stockage ; un message gardé sur iOS se lit sur Android et l'inverse | rien |
| **2** | **Lien et durée d'accès**, #26056 | `KernelVaultModel.swift`, `KernelPanelLock.swift`, `KernelSettingsView.swift`, `Router.swift` ; miroir Android | horloge avancée ; arrière-plan pendant le délai ; dossier à code propre fermé à sa minute sous un délai de 5 ; MK absente pendant le délai, et l'état relu reste « ouvert sans MK » ; valeur inconnue ; source disparue ; saut au message | 1 ; la branche « rester dans le Kernel » s'active au lot 4 |
| **3** | **Signets de publications et de communautés**, #26059. 3a contrat et `POST_DELETED` ; 3b SDK iPhone et cœur Android ; 3c écrans | `types/kernel-kept.ts`, vecteurs, `routes/posts/core.ts` ; `KernelKeptFolder.swift`, `KernelKeptShelf.kt` ; `KernelKeepPublication.swift` | le manifeste ne contient que le lien ; manifeste d'un signet et du plus petit message : même taille ; manifeste ancien de 4 Kio encore lu ; humeur balayée après échéance : jamais « supprimée » ; humeur supprimée avant : « supprimée » ; story échue d'autrui servie en `200` : rien de dessiné ni chargé, même `granted`, et `expiredViewAt` toujours vide ; table D10 réponse par réponse, une panne ne dit jamais « supprimée » ; `POST_DELETED` refusé au bloqué, au hors audience et au visiteur ; carte affichée : aucune vue comptée, rien sur le disque ; lien scellé sur iPhone lu sur Android, et l'inverse | 1 ; parallèle à 4 |
| **0** | **Quota et balayage**, #21490 | `KernelVaultService.ts`, `jobs/index.ts` | refus au quota ; reprise d'un `DESTROYING` ; `PENDING` balayé | rien ; après 1a (même fichier), avant 6 |
| **4** | **Déplacer une conversation non E2EE**, #26057. 4a marqueur, lecteur unique, cliquet ; 4b lectures et sockets ; 4c notifications et appels ; 4d destruction et reprise ; 4e iOS ; 4f Android. L'entrée n'apparaît qu'une fois 4a à 4d servis. Audit | `schema.prisma`, neuf `services/kernel/kernelConversations.ts`, les sites du § 5, `eraseKernelOf.ts`, `kernel-effects.ts` | cliquet ; deux appareils dont un ancien ; push identique à un message sans aperçu, identifiants en moins ; `notification:new` muet ; réponse à un non-membre identique octet pour octet, en lecture et en écriture ; tête-à-tête caché ou absent : même réponse ; garde de source iOS et Android ; accusés identiques vus par l'autre ; destruction, coffre neuf, puis `PUT` et `DELETE` sur l'ancien marqueur : réponse du non-membre, ligne inchangée ; reprise : refus après réinitialisation par chacun des chemins, annulation, échéance ; plantage entre requête et purge ; message en attente non perdu ; fouille du disque après purge | 1, 2 |
| **5** | **Déposer sans code**, #25158, puis E2EE déplacée. Audit, puis audit tiers | nouveaux `KernelDeposit.*`, route de dépôt | vecteurs RFC 9180 ; clé remplacée refusée ; dépôt sans lecture ni suppression ; quota | 0 |
| **6** | **Médias aussitôt rangés**, #26058 | `ReceivedMediaAutoSaver.swift`, `PushedMediaAutoSaveQueue.swift`, dossiers du Kernel | une seule copie avec deux appareils ; dépôt `PENDING` d'un autre appareil jamais touché ; média supprimé du Kernel jamais redéposé ; éphémère et vue unique jamais copiés ; rien sur le disque ; reçu verrouillé | 0, 4 ; se ferme avec 5 |
| **7** | **La présentation dit tout**, #26060 | `KernelIntro*.swift`, `kernel.d/` Android, sept langues | chaque promesse liée à la présence de sa fonction | après chaque lot |

Ordre : **1 → 2 → 3 en parallèle de 0 → 4 → 5 → 6**, et 7 au fil de l'eau.

Contraintes pour le lot 1 :
- Ne pas ajouter de cas à `KernelCategory` tant que `allCases` sert à créer le coffre (`KernelVaultModel.swift:202`) : un type distinct, `KernelFolder`.
- Créer la clé `KEPT` **avant** `narrowKeys`, qui efface MK.
- `KernelFeed.needsListing` compare un compte servi à un compte affiché : pour `KEPT`, compter les lignes **reçues**, illisibles comprises, sinon le dossier se relit sans fin. `KEPT` n'utilise pas le plafond de 2 000.
- L'assemblage d'un contenu ne s'écrit jamais sur le disque en clair : la source composite lit chaque pièce là où elle est, puis des zéros.
- Le contenu de iOS se lit aujourd'hui en entier (`KernelVaultModel+Items.swift`, `content(of:)`) : ajouter une lecture par intervalle de parts.
- Avant #25158, garder un message demande le code, comme un média aujourd'hui.
- #22972 est ouverte : vérifier que la version distribuée embarque le client OPAQUE, sinon le lot n'atteint personne hors développement.

## 8. Questions au porteur

1. **Après destruction du Kernel, une conversation déplacée se reprend-elle avec le mot de passe du compte, après 3 jours d'attente annoncés ?** Défaut : oui. En pratique, un voleur attend 3 jours avec un téléphone déverrouillé déjà ancien et le mot de passe, 6 avec le mot de passe seul, 10 s'il doit réinitialiser. Coûts : tant que la reprise n'est pas finie, aucun nouveau tête-à-tête ne s'ouvre et aucun lien d'invitation ne se suit ; sans courriel ni numéro vérifié, pas de reprise.
2. **Qui a déplacé une conversation doit-il ouvrir son Kernel pour écrire à toute personne nouvelle, afin que l'app ne trahisse jamais laquelle est cachée ?** Défaut : oui.
3. **Si Images a son propre code, une photo gardée dans un message s'ouvre-t-elle quand même avec le code du Kernel ?** Défaut : oui, et l'app le dit.
4. **Un appel venant d'une conversation cachée sonne-t-il, sans nom, et se décroche-t-il sans code ?** Défaut : oui.
5. **Les nouveaux médias d'une conversation déplacée sont-ils copiés d'office, dans un quota de 2 Gio par compte ?** Défaut : oui ; l'historique se montre sans être copié.

6. **Les conversations déjà verrouillées passent-elles dans le Kernel sur proposition, jamais d'office ?** Défaut retenu : oui (D3), révisable par le porteur.

Tranché par le porteur le 2026-12-23 : la règle de reprise de la question 1, acceptée ; une publication se garde comme un signet, sans copie (D10) ; « Verrouiller » mène au Kernel (D3). Pris par défaut, révisable : une communauté suit la règle des signets (D9).

## 9. Audit du 2026-12-23, première version

| Constat | Réponse |
|---|---|
| F1 taille des pièces | confirmé ; un seul contenu bourré par paliers (D2, § 3, § 6) |
| F2 plafond de 2 000 lignes | confirmé ; une ligne par message, lecture par identifiant, plus de plafond (D2) |
| F3 format incomplet | confirmé ; table par type, auteur facultatif, KLIPY sans fichier (D2, § 3) |
| F4 évolution du format | confirmé ; `sha256` et `parent` retirés, sans objet avec un seul élément (§ 3) |
| F5 instantané | confirmé ; double lecture du portillon, en local pour ne pas désigner le message (D2) |
| F6 code propre sur Images | confirmé ; défaut choisi et dit (D2, question 3) |
| F7 effacement sur parole du serveur | confirmé ; aucun effacement automatique (D2) |
| R1 dédoublonnage | confirmé **pour un dépôt `PENDING`** ; un élément déjà `COMMITTED` n'est pas réécrit et reste lisible (`KernelVaultModel+Items.swift:181`, `KernelLibrary.kt`, `KernelVaultService.ts:797`) (D5) |
| R2 reprise au mot de passe | confirmé ; plus grave que dit, `lastPasswordChange` est incomplet (D6) |
| R3 écriture et tête-à-tête | confirmé ; réponse du non-membre et réponse uniforme (D3) |
| R4 notification reconnaissable | confirmé ; forme « sans aperçu » existante (§ 4) |
| R5 minute des dossiers | confirmé ; le plus court des deux termes (D7) |
| R6 surfaces oubliées | confirmé ; ajoutées, avec une garde côté apps (§ 4, § 5) |

## 10. Audit de la reprise, 2026-12-23

Deux rédactions de D6 refusées, la troisième acceptée pour la conception. Tout est repris dans D6, D3, § 3 et § 4. Le code du lot 4d garde son propre audit avant fusion.

| Constat | Suite |
|---|---|
| Une demande mûre servait pour une destruction future | `throughEpoch`, clôture à chaque destruction, expiration |
| « Une autre époque » n'était pas défini | une loi selon l'état du coffre, une seule fonction |
| La fin ne redemandait que le mot de passe | toutes les conditions rejouées, une transaction, un seul gagnant |
| Dates absentes ou mal datées | refus ; `credentialsChangedAt`, plancher à la mise en service, cliquet |
| Alerte neutralisable par éviction des sessions | preuve d'envoi exigée, relance de l'attente |
| Un seul canal pouvait être l'appareil du voleur | seul un contact vérifié fait preuve |
| Une ancienne preuve pouvait se réécrire après une relance | preuve datée du début de l'envoi, écriture conditionnelle, comparaison à la fin |
| Coffre recréé à l'époque 1 devant de vieux marqueurs | plus haute époque des marqueurs + 1 |
| « En attente de reprise » désignait la personne | même réponse pour tous |
| Lien du courriel suivi par un filtre | page, puis geste |

## 11. Relecture cryptographique, 2026-12-25

Conception relue contre le code (`dev` à `5a21e465f5`). Lots 1 et 3 acceptés. Lots 4 et 6 acceptés aux conditions du tableau, à tenir avant leur code. Lot 5 refusé tel qu'il est écrit : il lui faut sa propre conception, puis un audit tiers. Le tableau ne reprend que ce qui touche la conception ; cette relecture n'est pas un audit tiers.

| Constat | Suite |
|---|---|
| Conversation E2EE déplacée (lot 5) : le clair rangé sur l'appareil est la seule copie de l'historique (`E2EERecordVault.swift:19-22`), D5 le purgerait | il reste sur l'appareil, scellé sous une clé du Kernel, et ne part jamais d'office au serveur ; D4, D5 et D6 à réécrire pour ce cas ; `KERNEL_E2EE_NOT_YET` tient jusque-là |
| Garder un message E2EE remplace la protection de la conversation par celle du code du Kernel, et rien ne le dit | l'app le dit avant de garder ; accepter avec un accord explicite (défaut) ou refuser : question au porteur |
| Fichiers joints d'une conversation déplacée (lot 4) : le § 5 ne cite que la recherche de pièces | toutes les routes de fichiers entrent au § 5 ; le cliquet du § 4 couvre aussi `Message` et `MessageAttachment` |
| Appel d'une conversation déplacée (lot 4c) : « sans nom » n'était prévu qu'à l'écran | neutralisé dans la passerelle, avant l'envoi : ni nom, ni auteur, ni avatar, ni conversation, ni titre ; un ancien client doit encore sonner |
| Copie automatique (lot 6) : son identifiant se calcule sous MK, absente quand le Kernel est fermé | identifiant aléatoire, source dans le manifeste scellé, doublons retirés à l'ouverture ; les suppressions vivent dans une liste scellée sous MK, l'état `REMOVED` disparaît (D5) |
| Dossier à code propre et copie automatique : rien n'était dit | le code du dossier prime ; sans clé de dépôt épinglée, pas de copie et l'app le dit ; jamais un repli vers un autre dossier (D5) |
| Une dérivation nouvelle sans sel ni version (`kernel-dedup`) | le format v1 ne change pas ; toute dérivation nouvelle porte son sel, son usage et sa version, avec des vecteurs communs (§ 3) |
| Le serveur peut oublier un marqueur sans que l'app le voie (lot 4) | la liste des conversations déplacées se scelle sous MK et se compare à l'ouverture (D3) |
| Un message déposé sans code n'est pas une preuve de qui l'a écrit (HPKE en mode base) | « ajouté sans code » se lit en liste comme en fiche, sur iPhone et Android |
| Le § 1 est en retard sur le code | le balayage tourne chaque heure (`jobs/kernel-sweep.ts`), le quota est de 20 Gio et 10 000 éléments (`kernel-quota.ts`), le web a un client Kernel (`apps/web/src/lib/kernel/`) |

**Ce qui tient** : une clé aléatoire par élément ; rôles, rangs et fins de segments liés par AAD ; clé de dépôt épinglée après preuve ; signet indiscernable du plus petit message ; loi de reprise de D6 pour une conversation non E2EE.
