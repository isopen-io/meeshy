# Le Kernel garde messages, conversations, communautés et publications — conception (#26054)

Date : 2026-12-23. Jalon 392, issues #26054 à #26060. Relevé sur `dev` local `7275a1dc381`, arbre partagé.
Statut : **conception à relire par `auditeur-adversarial`**. Aucun code écrit, aucun test lancé.
Convention : **[lu]** = constaté dans le code, avec fichier:ligne ; **[supposé]** = à vérifier par le lot qui s'en sert.

## Résumé

**Garder un message.** « Ajouter au Kernel » fabrique une copie complète du message : texte, traductions, auteur, date, photos, sons. La copie est chiffrée sur le téléphone. Elle reste lisible si la conversation, le message ou le compte de l'auteur disparaît. Un message éphémère, à vue unique ou flouté ne se garde pas.

**Revenir à la conversation.** Le message gardé porte un lien. Si la conversation est elle aussi dans le Kernel, on y reste. Sinon on passe dans les Chats et le Kernel se ferme aussitôt, ou après 1 ou 5 minutes si on l'a réglé ainsi.

**Déplacer une conversation.** Elle disparaît des Chats, de la recherche, du partage, des widgets et de Siri, sur tous les appareils. Ses notifications disent seulement « Nouveau message ». On la lit dans le Kernel, avec le code.

**Ce qui n'est pas protégé.** Déplacer *cache*, cela ne *chiffre* pas. Si la conversation n'était pas chiffrée de bout en bout, Meeshy peut toujours lire ses messages, et les autres participants gardent les leurs. Meeshy sait aussi quelles conversations ont été déplacées : c'est nécessaire pour les cacher partout. L'écran le dit.

**Si le Kernel est détruit.** Les copies sont perdues pour toujours. Une conversation déplacée ne revient pas toute seule dans les Chats : elle reste cachée, et son propriétaire la reprend avec le mot de passe de son compte.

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
| Sortir efface les clés puis révoque la session ; l'arrière-plan aussi | `KernelVaultModel.swift:370`, `:388`, `:409` | Un délai est une exception à écrire, pas un réglage existant |
| Session serveur : 15 min glissantes | `KernelVaultService.ts:66`, `:604-613` | Borne haute de tout délai local |
| `sweep()` n'est appelé par aucune tâche ; aucun quota | recherche dans `services/gateway/src` ; `KernelVaultService.ts:838` ; #21490 | Préalable à toute copie automatique |
| La base arrondit la taille, mais les parts sont stockées telles quelles | `KernelVaultService.ts:782` contre `routes/me/kernel.ts` (`PUT …/parts/:n`) | La taille exacte est visible sur le stockage : un texte court doit être bourré **avant** scellement |
| La sortie de contenu a une loi unique ; le flou n'en fait pas partie, l'appelant le compose | `packages/MeeshySDK/Sources/MeeshySDK/Models/ContentExitLaw.swift:28-29`, `:161`, `:203` | Portillon tout trouvé |
| Aucun réglage « mon message ne s'enregistre pas » trouvé dans le schéma ni dans les types | recherche `allowSave`, `allowDownload`, `canSave`… | Le critère de #26055 « que son auteur interdit d'enregistrer » n'a **aucune donnée** derrière lui aujourd'hui |
| Le verrou par PIN est local à l'appareil et laisse la ligne dans la liste | `apps/ios/Meeshy/Features/Main/Services/ConversationLockManager.swift:77`, `:118` | Ce n'est pas un déplacement ; ses points de passage iOS se réutilisent |
| Son miroir écrit la liste des conversations verrouillées en clair dans le groupe d'apps | `apps/ios/MeeshyNotificationExtension/NSELockedConversationMirror.swift:51-84` | À ne pas étendre au Kernel : la liste serait lisible sans code |
| La liste a déjà une clause de périmètre par lecteur et des pierres tombales | `routes/conversations/utils/list-viewer-scope.ts:42`, `utils/delta-tombstones.ts:67` ; iOS `ConversationDeltaRules.swift:156` | Un ancien client sait déjà retirer une ligne |
| 71 fichiers de la passerelle emploient `PARTICIPATION_VIVANTE`, d'autres `isActive` nu | `packages/shared/utils/participation-vivante.ts:43` | Fermer « à la main » en oublierait : il faut un cliquet |

## 2. Décisions

### D1. Modèle : un dossier « KEPT » à côté des quatre catégories

**Choix.** `KERNEL_CATEGORIES` ne bouge pas. Une seconde liste, `KERNEL_FOLDERS = [...KERNEL_CATEGORIES, 'KEPT']`, valide les éléments. Messages, publications et références de communauté vivent tous dans `KEPT` ; leur nature est **dans le manifeste chiffré**. Une conversation déplacée n'est pas un élément : c'est un marqueur (D3).

**Raison.** Le serveur apprend « n éléments gardés », pas « n messages et n communautés ». Un genre futur ne demandera ni migration ni changement de serveur.

**Compatibilité.**

| Cas | Ce qui se passe |
|---|---|
| Ancien client, nouveau serveur | `categories` garde exactement ses quatre valeurs. Le dossier est servi dans un champ neuf, `folders`, que l'ancien client ignore. `KEPT` ne sort que si on le demande. |
| Nouveau client, ancien serveur | Pas de champ `folders` : l'entrée « Ajouter au Kernel » d'un message est absente. |
| Coffre créé avant | Pas de clé `KEPT`. Le nouveau client la crée au premier message gardé, coffre ouvert, scellée sous MK. |
| Deux appareils la créent ensemble | L'unicité `[vaultId, category]` tranche ; le perdant reçoit la clé du gagnant et l'ouvre avec MK. **Une clé existante ne s'écrase jamais** : ce serait perdre tout le dossier. |
| Ancien client qui change le code | Il ne ré-enveloppe que MK (`KernelVaultService.ts:661-666`) : `KEPT` reste lisible. |
| Genre inconnu d'un client | Ligne « Élément d'une version plus récente, mets Meeshy à jour ». Jamais écartée en silence. |

**Ce qu'on perd.** Pas de code propre par genre, et pas de code propre pour `KEPT` en première version. Pas de compte par genre avant ouverture. Un ancien client ne dit pas que ces éléments existent.

**Écarté.** Ranger un message dans `DOCUMENT` ne demandait aucun changement de serveur, mais un client livré l'aurait montré comme un fichier inconnu, avec le nom de l'auteur. Quatre catégories neuves auraient dit au serveur ce que l'on garde.

### D2. La copie d'un message

- **Moment figé.** La copie dit ce que l'appareil affichait à cet instant. Une modification ultérieure ne la change pas.
- **Fabriquée sur l'appareil, dans tous les régimes.** Le serveur ne reçoit que du scellé. Pour une conversation E2EE, c'est le texte déjà déchiffré localement ; un message que l'appareil n'a pas pu déchiffrer ne se garde pas.
- **Traductions.** L'original, sa langue, et toutes les traductions présentes sur l'appareil. L'affichage descend le Prisme comme ailleurs.
- **Pièces.** Copiées en éléments `KEPT` de rôle `piece`, l'original et non un aperçu. Le message est validé **en dernier** : il n'apparaît jamais à moitié. Une pièce qui échoue arrête la garde et le dit.
- **Réponse citée.** Copiée seulement si `quotedContentMayLeave` l'autorise (`ReplyReference+Follow.swift:116`) ; sinon « message cité non gardé ».
- **Portillon.** `ContentExitLaw.exportable`, **et** non flouté (message et pièces), **et** non supprimé, **et** ni avis système, ni appel, ni position en direct. Refus ⇒ entrée absente.
- **« Interdit d'enregistrer ».** Aucune donnée n'existe. Le portillon est une fonction unique : si un tel réglage naît, il s'y branche. #26055 ne doit pas annoncer cette garantie.
- **Le serveur ne peut pas faire respecter ce portillon** : il ne voit pas ce qui est gardé. Un client modifié peut tout copier, comme une photo de l'écran.
- **Ce n'est pas une preuve.** Rien ne prouve que l'auteur a écrit ce texte. L'écran dit « Copie gardée le … », jamais « certifié ».

**Ce qu'on perd.** Les réactions, les accusés et les pistes vocales traduites non affichées. Une photo déjà gardée dans Images est stockée deux fois. L'auteur qui supprime son message pour tous n'efface pas la copie : c'est la directive, et cela mérite un avis de `conformite-juridique`.

### D3. Conversation déplacée : un marqueur côté serveur

| | Marqueur serveur | Liste chiffrée seule |
|---|---|---|
| Cachée sur un appareil neuf, sur le web, sur un ancien client | oui | **non** : visible jusqu'au code, ou toujours |
| Notifications neutres | oui, à la source | non : le nom et le texte partent chez Apple et Google |
| Ce que le serveur apprend | **ce compte juge cette conversation sensible, et depuis quand** | rien |
| Ce que l'appareil verrouillé garde | rien | la liste, lisible sans code |

**Choix : le marqueur.** La liste seule ne tient pas « plus visible dans aucun filtre », et elle laisserait les notifications parler. Le serveur connaît déjà l'appartenance ; il apprend un fait de plus, et ce fait est délicat : il désigne ce que la personne veut cacher.

**Où.** Un modèle séparé, `KernelConversation`. Ni une colonne de `Participant`, que d'autres membres peuvent se voir servir, ni une colonne des préférences, diffusées à tous les appareils (`conversationPreferencesSync.ts:55`). Aucun `include` existant ne peut le laisser sortir.

**Règle d'accès.** Lire une conversation déplacée exige l'authentification du compte **et** une session Kernel valide de la même époque. Sans elle, la réponse est la même que pour une conversation inexistante (404). Un lecteur en erreur ferme : il ne sert pas la ligne.

**Écrire sans session reste accepté** (réponse réduite à l'identifiant). Un ancien appareil peut avoir un message en attente ; le refuser le perdrait. Celui qui écrit doit déjà connaître l'identifiant.

**Le geste.** `PUT` idempotent, coffre ouvert, en ligne seulement. L'app refuse tant qu'un message est en attente d'envoi. La confirmation dit : ce que Meeshy voit encore (D4), que la conversation disparaît du web et des versions anciennes, et ce que ferait la destruction du Kernel (D6).

**Une conversation E2EE attend le lot 5.** Ses messages arrivent quand le Kernel est verrouillé, et la copie déchiffrée de l'appareil peut être la seule [supposé] : il faut pouvoir la sceller sans code (#25158). D'ici là, « Déplacer » y est absent.

### D4. Dire la vérité

Déplacer cache ; cela ne chiffre pas. Phrases proposées :

- Conversation non E2EE : **« Cachée de tes Chats. Meeshy peut encore lire ses messages : elle n'est pas chiffrée de bout en bout. »**
- Conversation E2EE : **« Cachée de tes Chats. Seuls les participants peuvent lire ses messages. »**
- Dans les deux cas : **« Les autres participants gardent leur copie. Meeshy sait que tu as déplacé cette conversation. »**
- Médias (D5), non E2EE : **« Copie chiffrée dans ton Kernel. L'original reste dans la conversation. »**

Jamais « sécurisée », « protégée » ou « secrète » pour une conversation en clair. Aucune pastille de chiffrement empruntée au Kernel.

**Proposer l'E2EE ?** Oui, par un lien discret dans la fiche, jamais dans le geste de déplacement et jamais automatiquement. L'E2EE est irréversible (#12949), se voit chez les autres, et ne rechiffre pas le passé.

### D5. Les médias aussitôt dans le Kernel

Deux étages, pour tenir « immédiatement » sans attendre #25158 :

1. **Vue immédiate.** Dès le déplacement, les médias de la conversation se lisent dans les dossiers du Kernel, par sa session, sans copie. L'historique y est aussi. Rien n'est dans la galerie Meeshy ni la pellicule.
2. **Copie scellée.** Tout média nouveau est copié dans sa catégorie. Avant #25158, au prochain passage dans le Kernel ouvert ; après, dès réception, sans code.

**« Une seule fois ».** `clientItemId = HMAC-SHA256(dedupKey, attachmentId)`, avec `dedupKey = HKDF(MK, info "kernel-dedup")`. Un simple condensat laisserait le serveur relier l'élément au média. Un média copié n'est montré qu'une fois.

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
- **Reprise** : « 2 conversations étaient dans ton ancien Kernel. » Avec le **mot de passe du compte** : les mettre dans le nouveau Kernel, ou les rendre aux Chats. Le nombre seul s'affiche avant.
- **Destruction volontaire** : trois choix, avec « laisser cachées » par défaut, « remettre dans les Chats » (coffre ouvert), « supprimer pour moi ».
- **Courriel E5** : « 2 conversations restent cachées ; reprends-les avec le mot de passe de ton compte. » Aucun nom.
- **Le lien de courriel** suit le défaut. **Supprimer le compte** efface aussi les marqueurs (`eraseKernelOf.ts`).
- **E2EE** : le serveur rend les enveloppes, pas ce que l'appareil avait déchiffré. Cet historique peut être **perdu**. La confirmation du déplacement le dit avant.

**Ce qu'on perd.** Après destruction, la protection tombe du code du Kernel au mot de passe du compte. Un compte sans mot de passe a besoin d'une autre ré-authentification, à définir : `/kernel/destroy` ne connaît que le mot de passe.

### D7. Durée de l'accès quand on sort

- **Valeurs** : Immédiatement (défaut), 1 minute, 5 minutes. Rien au-delà ; toute valeur inconnue vaut « immédiatement ».
- **Portée** : toute sortie vers le reste de Meeshy, app au premier plan. Le délai court une fois et ne se prolonge pas en restant dehors. Horloge monotone : changer l'heure n'allonge rien.
- **Pendant le délai** : MK est effacée (précédent `narrowKeys`, `KernelVaultModel.swift:455`), restent les clés de dossier, en mémoire. Jamais dans le trousseau ni sur le disque. Une capsule « Kernel encore ouvert · Fermer » reste visible. Changer un réglage redemande le code.
- **Ferme toujours aussitôt** : arrière-plan, écran verrouillé, `kernel:state`, déconnexion, changement de compte, arrêt de l'app.
- **Réglage** : par appareil, dans le trousseau, modifiable coffre ouvert après saisie du code. Pas synchronisé : un serveur ne doit pas pouvoir l'allonger.

**Ce qu'on perd.** À 5 minutes, qui prend le téléphone déverrouillé entre sans code. Cela amende le § 16 de la conception du Kernel, qui avait retiré tout délai.

### D8. Hors ligne, plusieurs appareils, plantage, groupe, quota

- **Hors ligne.** Le Kernel ne s'ouvre pas (conception § 5.4). Garder ou déplacer est refusé avec une phrase claire, jamais mis en file en clair. Après #25158, la file ne contient que du scellé.
- **Plusieurs appareils.** Un appareil **verrouillé ne reçoit pas** la liste de ce qui est caché : il reçoit des retraits, par les pierres tombales existantes. Un événement neuf porte la suite ; ne pas ajouter de raison à `kernel:state`, que tout ancien client traite en verrouillant (`KernelPanelLock.swift:122`).
- **Plantage pendant une garde.** Les identifiants clients rendent la reprise idempotente **tant que l'app vit** ; la DEK n'est qu'en mémoire. Après un arrêt, les dépôts `PENDING` sont balayés (24 h, si `sweep()` tourne) et une pièce sans parent, vue après lecture **complète** du dossier et vieille de 24 h, est effacée par l'app.
- **Plantage pendant un déplacement.** Un journal local « purge due » s'écrit avant la requête. Au démarrage, on relit l'état et on finit la purge.
- **Groupe.** Le marqueur ne concerne que celui qui déplace. Mentions, arrivées et changements de rôle deviennent neutres. Exclu puis réinvité : elle reste cachée.
- **Tête-à-tête.** Écrire à la même personne retrouve la conversation existante (`core-lifecycle.ts:273-293`). Ne jamais en créer une seconde. L'app demande d'ouvrir le Kernel ; un observateur peut en déduire pourquoi. Résidu assumé.
- **Accusé « distribué ».** Un appareil qui ne reçoit plus rien n'accuse plus : les autres verraient une différence. Le serveur le pose lui-même là où il l'aurait posé avant le déplacement.
- **Quota.** #21490 passe avant D5. Quota plein : la vue immédiate continue, la copie s'arrête et le dit. Garder un message est refusé **avant** l'envoi.

### D9. Communauté : une référence, pas un déplacement

**Choix.** On garde une carte : nom, image, description, date, lien. La communauté reste visible ; chacun de ses salons où l'on est peut être déplacé comme une conversation. L'action s'appelle « Garder une référence ».

**Raison.** Une communauté est aussi une page, des publications, des membres et des salons à venir. La « cacher » d'un geste promettrait plus que ce qui serait fermé.
**Ce qu'on perd.** Pas de disparition en un geste.

### D10. Publications

| Cas | Ce qui se garde |
|---|---|
| Mon œuvre (post, réel, story) | texte, traductions, date, médias, scène |
| Publication simple d'autrui, que l'app laisse sortir | texte, traductions, auteur, date, médias |
| Publication d'autrui avec une scène ou des effets | texte affiché, auteur, date, lien. **Ni la scène, ni les fichiers** : la scène ne fait que borner un recadrage, et la source entière montrerait ce que l'auteur a masqué (`KernelKeepPublication.swift:35-41`) |
| Story ou humeur d'autrui | auteur, date, lien. Son contenu devait disparaître |
| Repartage | l'auteur de l'œuvre décide, par `kernelWorkAuthorId` (`:104`) |

Le serveur ne sait pas dire « l'auteur autorise l'enregistrement » : la règle est celle du code existant, `mayLeaveRawToKernel`. **Ce qu'on perd** : une story d'un ami n'est qu'un lien qui expirera.

## 3. Formats

Spécifications suivies : OPAQUE RFC 9807 (ouverture, inchangée) ; HKDF RFC 5869 ; AES-256-GCM NIST SP 800-38D ; HPKE RFC 9180 (#25158 seulement). La hiérarchie `code → MK → CK → DEK` et `KernelCrypto` v1 ne changent pas. Aucune primitive nouvelle.

**Clé du dossier.** `CK_KEPT`, 256 bits, tirée sur l'appareil, scellée sous MK avec l'AAD existante `ck:KEPT:v1` (`KernelCrypto.swift:77`).

**Manifeste** (`KernelManifest`, champs ajoutés facultatifs) :

```
mimeType : "application/vnd.meeshy.kept+json"        (pièce : son vrai type)
kept     : { v: 1, kind: "message"|"post"|"community", role: "root"|"piece",
             parent?: clientItemId, authorName?, excerpt? (280 caractères), sentAt? }
pad      : bourrage, pour que le manifeste scellé tombe sur un multiple de 1 Kio
```

**Corps d'un message**, contenu de l'élément `root`, JSON UTF-8 bourré d'espaces jusqu'à une puissance de deux, 4 Kio au moins, **avant** scellement :

```
{ v: 1, kind: "message", keptAt,
  text: { content, language, translations: [{ language, text }] },
  author: { userId, username, displayName, avatarPiece? },
  sentAt, editedAt?,
  pieces: [{ clientItemId, sha256, mimeType, name, size, width?, height?, durationMs?,
             caption?: { text, language, translations },
             transcript?: { text, language, translations } }],
  quote?: { author, sentAt, text } | { withheld: true },
  sticker?, location?,
  ref: { conversationId, messageId, conversationTitle, conversationType, wasE2EE } }
```

- Dates en ISO 8601 UTC, en millisecondes. Ne pas reprendre `addedAt`, compté depuis 2001 par Foundation.
- `sha256` relie le message à ses pièces : une pièce échangée par un serveur malveillant est refusée. L'AAD de la DEK lie déjà chaque clé à son `clientItemId`.
- L'avatar est copié en pièce : une adresse distante cesserait de répondre, et la consulter dirait au serveur ce que l'on relit.
- `v` ou `kind` inconnu ⇒ « mets à jour », contenu conservé. Champ inconnu ⇒ ignoré.
- `post` : `text`, `author`, `sentAt`, `pieces`, `scene?` (la mienne seulement), `ref: { postId, type }`. `community` : `name`, `description`, `avatarPiece?`, `ref: { communityId }`.

Schéma Zod dans `packages/shared/types/kernel-kept.ts`, vecteurs dans `packages/shared/fixtures/kernel-kept.vectors.json`, rejoués par Swift et Kotlin.

**Modèle ajouté** :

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
```

Pour les pierres tombales, `movedAt` suffit. La sortie du Kernel efface la ligne et la conversation redevient neuve pour le delta. Les index se posent par une migration nommée, jamais par `db push`.

## 4. Contrat d'API

Toutes les routes exigent le compte ; **S** = session Kernel en plus. Erreurs au format `sendError`, jamais 401 pour un coffre.

| Route | Effet |
|---|---|
| `GET /me/kernel` | inchangé, plus `folders: [{ folder: "KEPT", ready, itemCount }]` et `heldConversations: n` si le coffre a été détruit. `itemCount` compte aussi les pièces : l'app ne l'affiche pas |
| `POST /me/kernel/setup/finish` | accepte `folders?` ; les quatre catégories restent seules obligatoires |
| `POST /me/kernel/unlock/finish` | plus `folders: [{ folder, wrappedKey }]` ; `categories` inchangé |
| `POST /me/kernel/folders` **S** | `{ folder, wrappedKey }`, crée si absent, rend **toujours** la clé en place |
| `POST` et `GET /me/kernel/items` **S** | acceptent `category: "KEPT"` ; manifeste borné à 256 Kio ; `413 KERNEL_QUOTA_EXCEEDED` avec #21490 |
| `PUT /me/kernel/conversations/:id` **S** | déplace ; idempotent ; exige d'en être membre ; `409 KERNEL_E2EE_NOT_YET` avant le lot 5 |
| `DELETE /me/kernel/conversations/:id` **S** | rend aux Chats |
| `GET /me/kernel/conversations` **S** | la liste, même forme que `GET /conversations` |
| `POST /me/kernel/conversations/reclaim` | mot de passe du compte ; `{ to: "kernel"\|"chats" }` ; `kernel` exige **S** ; mêmes limites d'essais que la connexion |
| lectures existantes d'une conversation | avec `X-Kernel-Session` valide : servies ; sinon 404 comme une conversation absente |

**Socket.** Au déplacement, toutes les sockets du compte quittent la salle. `kernel:watch` (client, avec la session) les y remet, jusqu'au verrouillage ou à l'expiration. `kernel:conversations-changed` (serveur → `user:<moi>`) ne porte aucun identifiant.

**Push.** Type `kernel_activity`, titre « Meeshy », corps « Nouveau message », un seul identifiant de regroupement par compte. Ni identifiant de conversation, ni auteur, ni média, ni action rapide. Un ancien client l'affiche tel quel.

**Une fonction, un cliquet.** `kernelHiddenConversationIds(userId)` est le seul lecteur du marqueur. Un test inventorie toute lecture de `Participant` ou de `Conversation` faite pour un lecteur, et chacune déclare « filtre » ou « exemptée, parce que ». Une lecture nouvelle non déclarée est rouge.

## 5. Surfaces à fermer

| Surface | Fermeture | Où [lu] |
|---|---|---|
| Liste, filtres, archives, catégories, épinglées, demandes | clause de périmètre | `list-viewer-scope.ts:42`, `core-list.ts:216-218` |
| Delta de liste et `/sync` | retrait par pierre tombale | `delta-tombstones.ts`, `routes/sync/conversations.ts:205`, `sync/membership.ts:57` |
| Détail, messages, fils, sondages, épinglés, accusés, statistiques | 404 sans session | `routes/conversations/utils/access-control.ts` |
| Recherche de conversations, de messages, de pièces | exclusion | `routes/conversations/search.ts:151`, `routes/search/global-search.ts:86`, `routes/attachments/search.ts:252` |
| Partage, transfert, suggestions, mentions | exclusion serveur, puis magasins locaux | `ShareConversationStore.swift:23-29`, `utils/conversation-partners.ts:18`, `routes/mentions.ts:304` |
| Fiche d'une personne : médias partagés, « Écrire » | exclusion ; ouverture du Kernel | `services/relations/sharedMedia.ts:232` |
| Messages étoilés | exclusion ; les copies locales **en clair** sont purgées | `routes/me/starred-messages.ts`, `StarredMessagesStore.swift:12-43` |
| Widgets iOS, extension de partage | republication sans la conversation | `WidgetDataManager.swift:364`, `:443` |
| Siri, suggestions du système | ne plus donner l'intention ; supprimer les dons passés de la conversation | `NotificationService.swift:684-701`, `MeeshyAppIntents.swift` |
| Spotlight | aucune indexation trouvée ; un test le garde | recherche `CSSearchableIndex` |
| Badge, non-lus | exclue du compte ; signal dans le Kernel ouvert | `conversationUnreadBadge.ts:76-103` |
| Notifications : message, réponse, mention, réaction, membre, édition, appel manqué | `kernel_activity` ; la mention ne perce pas ; marqueur illisible ⇒ neutre | `mutedRecipients.ts:41` (la règle de la sourdine ne convient pas), `NotificationService.ts` |
| Bannières déjà livrées et centre de notifications | retrait au déplacement ; lignes `Notification` exclues | `ConversationLockManager.swift:69-71`, `visibleNotificationsWhere.ts` |
| Courriels, résumés | exclusion | à inventorier par le cliquet |
| Appel entrant | il **sonne**, « Appel Meeshy », sans nom ; décrocher ne demande pas le code, ouvrir le fil si | `CallIncomingRing.swift:344`, `:682`, `VoIPPushManager.swift:420` |
| Historique d'appels, Récents d'iOS | exclusion ; libellé neutre, car `includesCallsInRecents` vaut pour toute l'app ; les anciennes entrées des Récents **restent** | `callHistoryList.ts:45`, `CallKitProviderConfiguration.swift:23` |
| Activités en direct, Talkie, Bring, position, brouillons, messages programmés | exclusion ou libellé neutre | à inventorier |
| File hors ligne, salles socket | ni jointe ni mise en file sans session | `join-user-conversations.ts:81-101`, `drainAuthorization.ts:175` |
| Base locale, caches, enregistrement automatique | purge, puis mémoire seule | D5 |
| Web | disparaît ; la confirmation le dit ; lecture avec #21489 | |
| Android | mêmes retraits ; widgets, raccourcis dynamiques, cible de partage | `apps/android/app/.../widget/`, `.../shortcuts/` |
| Anciens clients | retrait par pierres tombales, 404, push neutre ; mais ils ne purgent peut-être pas tout leur disque [supposé] | |
| Administration | voit la conversation comme avant ; aucune route ne rend le marqueur ; l'accès direct à la base le montre | `routes/admin/users.ts:768` |
| Export des données | sans session : « n conversations dans ton Kernel, ouvre-le pour les exporter » ; avec : tout | `routes/me/export.ts:722` |
| Lien profond, ancien partage | demande le Kernel, sans titre | `Router.swift:679-704` |

Deux précédents iOS sont à étendre, pas à doubler : `ConversationLockGating` pour l'ouverture et `.conversationContentLocksDidChange` pour la republication. Le miroir en clair des identifiants, lui, ne doit pas porter le Kernel : le push étant neutre à la source, l'extension n'en a pas besoin.

## 6. Menaces

| Attaquant | Couvert | Pas couvert |
|---|---|---|
| **Serveur compromis** | copies de messages, de publications et de médias ; code ; genre et nombre exact de ce qui est gardé | messages d'une conversation non E2EE ; marqueur ; instants, tailles des médias, rythme ; refus de servir, effacement, retour à un ancien état du coffre |
| **Serveur malveillant qui remplace une clé** | clés de dossier (scellées sous MK) ; pièce échangée (`sha256`) | clé de dépôt de #25158 tant qu'elle n'est pas épinglée |
| **Téléphone volé, verrouillé** | clés effacées ; aucune liste des conversations cachées ; notification neutre | sauvegardes et blocs disque antérieurs au déplacement |
| **Téléphone pris déverrouillé** | Kernel fermé par défaut ; dix essais ne révèlent rien ; reprise au mot de passe du compte | la fenêtre de 1 ou 5 min si elle est réglée ; déduction depuis la fiche d'une personne |
| **Mot de passe du compte volé** | le Kernel reste fermé | il peut le détruire puis reprendre les conversations déplacées |
| **Attaquant réseau** | contenus scellés, en plus de TLS | volume et moment |
| **Autre participant** | n'apprend rien du déplacement | garde sa copie, peut tout transmettre |
| **Client modifié** | | contourne le portillon des contenus éphémères, comme une photo de l'écran |

**Hors du modèle.** Coercition ; déni plausible (le Kernel existe et se voit) ; système d'exploitation compromis ; captures d'écran par un tiers ; Apple et Google, qui voient qu'une notification part ; opérateur détenant la base **et** la clé OPRF (conception § 5.4).

**Revues externes requises, non acquises.** Audit cryptographique tiers avant toute annonce publique de garantie, surtout pour #25158 et l'E2EE déplacée. Avis juridique sur la conservation d'un message supprimé par son auteur et sur le marqueur. L'audit de l'agent `auditeur-adversarial` ne remplace ni l'un ni l'autre.

## 7. Lots

Chaque lot part en TDD et se livre derrière la présence de son champ ou de sa route. « Audit » = `auditeur-adversarial` avant fusion.

| # | Lot, issue | Fichiers principaux | Témoins | Dépend de |
|---|---|---|---|---|
| **1** | **Garder un message**, #26055. 1a serveur, 1b iOS, 1c Android ; le web suit #21489. Audit | 1a : `KernelVaultService.ts`, `routes/me/kernel.ts`, `types/kernel-kept.ts`, vecteurs. 1b : `KernelCrypto.swift` (manifeste), `KernelService.swift`, `KernelVaultModel+Items.swift`, neufs `KernelKeptMessage.swift`, `KernelKeptViews.swift`, `MessageMenuContext+Make.swift`. 1c : `core/kernel/.../KernelWire.kt`, `KernelManifest.kt`, `vault/` | décodage par les types **livrés** de la réponse du nouveau serveur ; coffre ancien ; course à la clé ; table du portillon ; message validé en dernier ; copie lisible, source supprimée ; aucun octet clair dans la base, Redis, les journaux ni le stockage ; un message gardé sur iOS se lit sur Android et l'inverse | rien |
| **2** | **Lien et durée d'accès**, #26056 | `KernelVaultModel.swift`, `KernelPanelLock.swift`, `KernelSettingsView.swift`, `Router.swift` ; miroir Android | horloge avancée ; arrière-plan pendant le délai ; MK absente pendant le délai ; valeur inconnue ; source disparue ; saut au message | 1 ; la branche « rester dans le Kernel » s'active au lot 4 |
| **3** | **Publications et communautés**, #26059 | `KernelKeepPublication.swift`, `KernelKeptMessage.swift` ; miroir Android | table D10 cas par cas ; scène d'autrui jamais copiée ; story d'autrui réduite au lien | 1 ; parallèle à 4 |
| **0** | **Quota et balayage**, #21490 | `KernelVaultService.ts`, `jobs/index.ts` | refus au quota ; reprise d'un `DESTROYING` ; `PENDING` balayé | rien ; après 1a (même fichier), avant 6 |
| **4** | **Déplacer une conversation non E2EE**, #26057. 4a marqueur, lecteur unique, cliquet ; 4b lectures et sockets ; 4c notifications et appels ; 4d destruction et reprise ; 4e iOS ; 4f Android. L'entrée n'apparaît qu'une fois 4a à 4d servis. Audit | `schema.prisma`, neuf `services/kernel/kernelConversations.ts`, les sites du § 5, `eraseKernelOf.ts`, `kernel-effects.ts` | cliquet ; deux appareils dont un ancien ; push sans aucun champ nominatif ; accusés identiques vus par l'autre ; destruction, puis reprise ; plantage entre requête et purge ; message en attente non perdu ; fouille du disque après purge | 1, 2 |
| **5** | **Déposer sans code**, #25158, puis E2EE déplacée. Audit, puis audit tiers | nouveaux `KernelDeposit.*`, route de dépôt | vecteurs RFC 9180 ; clé remplacée refusée ; dépôt sans lecture ni suppression ; quota | 0 |
| **6** | **Médias aussitôt rangés**, #26058 | `ReceivedMediaAutoSaver.swift`, `PushedMediaAutoSaveQueue.swift`, dossiers du Kernel | une seule copie avec deux appareils ; éphémère et vue unique jamais copiés ; rien sur le disque ; reçu verrouillé | 0, 4 ; se ferme avec 5 |
| **7** | **La présentation dit tout**, #26060 | `KernelIntro*.swift`, `kernel.d/` Android, sept langues | chaque promesse liée à la présence de sa fonction | après chaque lot |

Ordre : **1 → 2 → 3 en parallèle de 0 → 4 → 5 → 6**, et 7 au fil de l'eau.

Contraintes pour le lot 1 :
- Ne pas ajouter de cas à `KernelCategory` tant que `allCases` sert à créer le coffre (`KernelVaultModel.swift:202`) : un type distinct, `KernelFolder`.
- Créer la clé `KEPT` **avant** `narrowKeys`, qui efface MK.
- `KernelFeed.needsListing` compare un compte servi à un compte affiché : pour `KEPT`, compter les lignes brutes, pièces comprises, sinon le dossier se relit sans fin.
- Avant #25158, garder un message demande le code, comme un média aujourd'hui.
- #22972 est ouverte : vérifier que la version distribuée embarque le client OPAQUE, sinon le lot n'atteint personne hors développement.

## 8. Questions au porteur

1. **Après destruction du Kernel, une conversation déplacée reste-t-elle cachée jusqu'au mot de passe du compte ?** Défaut : oui.
2. **Une communauté se garde-t-elle comme simple référence, sans être cachée ?** Défaut : oui, ses salons se déplacent un par un.
3. **Un appel venant d'une conversation cachée sonne-t-il, sans nom, et se décroche-t-il sans code ?** Défaut : oui.
4. **Les nouveaux médias d'une conversation déplacée sont-ils copiés d'office, dans un quota de 2 Gio par compte ?** Défaut : oui ; l'historique se montre sans être copié.
5. **La story d'un ami se garde-t-elle seulement comme un lien, qui cessera de répondre ?** Défaut : oui.
