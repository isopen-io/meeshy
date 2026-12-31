# Sélecteur d'attachements « Sources » et My Kernel (Noyau) : premier jet de conception

Brouillon de design, relevé sur `origin/dev` `2579c8cb` le 2026-12-04. Statut : **à valider par le porteur**. Aucune ligne de code de feature n'est écrite avant l'ouverture des issues listées au § 12 (règle « aucune feature sans issue »).

Planche des vues : sources dans `docs/product/kernel-attachements/planche/` (cinq planches de 4 écrans : S, N accès, N ouvert, E, D), rendu publié en artifact : https://claude.ai/artifact/TFn5HL1MV9qXWaHKVYeXE4

## 0. Ce qui est demandé, en une phrase

Quand on veut partager un contenu, un seul sélecteur, proche de celui de Snap, donne accès à quatre sources : **mes Scènes** (stories, réels, publications déjà créées, chaque média gardant la référence vers sa publication), **la pellicule**, **les médias de mes conversations**, et **My Kernel**, un coffre chiffré de bout en bout ouvert par un code, où l'on garde images, vidéos, documents et musiques sans les publier. Le serveur ne voit jamais ce que contient le Kernel.

### Lectures retenues (à confirmer, chacune devient une issue `décision-produit`)

| # | Point ambigu | Lecture retenue | Pourquoi |
|---|---|---|---|
| L1 | « au-delà de 9 échecs » | La destruction tombe au **10e** échec consécutif. Les 8e et 9e échecs reposent 48 h chacun, le 9e envoie le dernier avertissement. | C'est la lecture littérale, et c'est la plus tolérante pour une action irréversible. Le seuil est une constante unique (`KERNEL_DESTROY_AT`), le passer à 9 ne coûte qu'une ligne et ses vecteurs. |
| L2 | Les mots de passe de catégorie ont-ils leur propre compteur ? | **Non, et ils ne se comptent pas** (décision du porteur du 2026-12-31, #26902, qui remplace le compteur commun). Seul le code du Kernel avance l'échelle. Un code de catégorie faux n'entraîne ni pause, ni courriel, ni effacement ; oublié, il se remplace avec le code du Kernel. | « Le code faux compté c'est uniquement pour accéder au kernel. » |
| L3 | « Les sections héritent du mot de passe » | Les **sections** sont les quatre catégories du Kernel : Images, Vidéos, Documents, Musique. Par défaut, ouvrir le Kernel les ouvre toutes. Une catégorie avec « code propre » demande un second code, même si ce code est identique à celui du Kernel. | C'est le seul découpage où « hériter » et « second mot de passe » ont un sens. |
| L4 | « Les images gardées sans publication » | Le Kernel reçoit ce qu'on y range explicitement : depuis le composer (« Garder dans mon Kernel », à côté de Publier et Envoyer), depuis la pellicule, depuis Fichiers, et depuis une pièce reçue en conversation. Les brouillons du composer (`ComposerAutosave*`) restent des brouillons. | Ranger automatiquement chaque capture non publiée dans un coffre à code transformerait un oubli en contenu verrouillé. |
| L5 | « Mail au bout de 3 échecs » | Le mail du 3e échec porte déjà les détails (heure, position, appareil). Ceux du 5e et du 7e y ajoutent le bouton « Tout supprimer maintenant ». | Le détail aide l'utilisateur dès la première alerte et ne coûte rien. |
| L6 | « Position » de l'appareil qui échoue | Par défaut la **position déduite de l'IP** (ville, pays, via `GeoIPService`). La position GPS n'est jointe que si l'utilisateur l'a autorisée pour cet usage dans les réglages du Kernel. | Envoyer la position précise d'un appareil exige un consentement explicite (RGPD) ; l'IP suffit à reconnaître « ce n'est pas moi ». |

## 1. L'existant, relevé dans le code

| Plateforme | Ce qui sert aujourd'hui à joindre un média | Fichiers |
|---|---|---|
| iOS | Le (+) du composer remplace le clavier par un carrousel de tuiles (Fichier, Contact, Position, Vocal, Emoji) au-dessus d'une **bande de médias récents** de la pellicule ; la poignée ouvre la photothèque système plein écran (`photosPicker`, 10 éléments). Les fichiers passent par `fileImporter`. | `Main/Components/UniversalComposerBar+Attachments.swift:245`, `RecentMediaStrip.swift`, `Composer/ComposerOpeningLibrarySheet.swift`, `Main/Views/ConversationView+AttachmentHandlers.swift` |
| iOS | « Lui envoyer un contenu » depuis la fiche d'un proche : grille de mes publications, réels et stories, envoyée comme **lien** vers la publication. | `Features/Together/ProfileSendContent*.swift` |
| iOS | Écran « Médias, liens et documents » d'**une** conversation (segments, recherche, aller au message). | `Main/Components/MediaHub/ConversationMediaHubView.swift` |
| Web | Le panneau des sources du composer (photo, caméra, fichier, position, vocal, emoji, sticker, contact) suit l'ordre iOS. La fiche d'un proche a sa jumelle « envoyer un contenu ». | `apps/web/src/components/composer-attachment-panel.tsx`, `profile-send-content-sheet.tsx`, `lib/profile/send-content.ts` |
| Android | Dock du composer et bande de médias récents. | `apps/android/feature/chat/.../ComposerDock.kt`, `RecentMediaSource.kt` |
| Gateway | Médias de **toutes** mes conversations, sans nommer de conversation, avec exclusion du contenu protégé : `GET /attachments/search`. Mes stories : `GET /posts/stories/mine`. Les posts d'un auteur : `GET /posts/user/:userId`. Médias d'une publication : `PostMedia` (`postId`). | `routes/attachments/search.ts`, `routes/posts/feed.ts:500` |
| Gateway | Verrou après échecs de connexion (5 essais, 15 min), alertes de sécurité par mail, géolocalisation d'IP, journal `SecurityEvent` (IP, user-agent, empreinte d'appareil, géo). | `services/LoginAttemptService.ts`, `EmailService.sendSecurityAlertEmail`, `GeoIPService.ts`, modèle `SecurityEvent` |
| Partout | E2EE des conversations (Signal), chiffrement au repos des pièces côté serveur (`AttachmentFileAtRest`, `ServerKeyVault`). **Rien n'existe pour un coffre personnel chiffré par un code.** | `packages/MeeshySDK/Sources/MeeshyE2EE`, `services/AttachmentEncryptionService.ts` |

Ce qui manque donc : une **porte unique** vers les sources (aujourd'hui la pellicule est dans le composer et mes publications sont dans la fiche d'un proche), un onglet « mes conversations » dans le composer (la route existe déjà), l'envoi d'un **média** de Scène avec sa référence (aujourd'hui on n'envoie que le lien), et tout le Kernel.

## 2. Principe d'interface

- **Une feuille, quatre sources.** Le (+) du composer garde son carrousel de tuiles ; la bande des récents devient la première rangée d'une feuille « Sources » qui se tire vers le haut (même geste qu'aujourd'hui vers la photothèque). En haut de la feuille, un segmenté à quatre entrées : **Scènes · Pellicule · Conversations · Kernel**.
- **Une sélection, toutes sources confondues.** On peut choisir une story, deux photos de la pellicule et un PDF du Kernel dans le même envoi ; le bac de sélection en bas de la feuille les montre dans l'ordre de choix, avec l'origine de chacun.
- **La même feuille sert partout où l'on choisit un média** : conversation, commentaire, composer de publication, avatar et bannière (mode « une image », suivi du recadrage existant `EntityImageRetouch`). Chaque hôte déclare les sources et les genres qu'il accepte ; une source qui ne peut rien donner n'apparaît pas (Loi 4 du panneau web : une tuile n'existe que si son geste a un effet).
- **Le Kernel est un onglet comme les autres, fermé à clé.** Toucher l'onglet montre le pavé de code ; tant qu'il est fermé, rien de son contenu (ni nombre, ni vignette floue) n'est rendu.

## 3. Les vues

Identifiants repris par la planche. « Réf. » donne la vue existante dont la nouvelle hérite.

### 3.1 Sélecteur (S)

| Id | Vue | Contenu et états | Réf. existante |
|---|---|---|---|
| S1 | Feuille Sources, cran moyen | Carrousel de tuiles actuel + bande des récents de la source courante + poignée. | `attachmentCarouselPanel` |
| S2 | Feuille Sources, plein écran | Segmenté Scènes / Pellicule / Conversations / Kernel, recherche, filtres de genre (Tout, Photos, Vidéos, Sons, Documents), grille, bac de sélection, bouton Envoyer (n). | photothèque système plein écran |
| S3 | Scènes | Sous-segmenté **Stories · Réels · Publications**. Grille 9:16 pour stories et réels, 4:5 pour les publications (mêmes rapports que `send-content.ts`). Chaque tuile porte un badge d'origine (type + date). Une publication à plusieurs médias s'ouvre en S3b. | `ProfileSendContentGrid` |
| S3b | Médias d'une publication | Les médias de la publication en grille, sélection individuelle, lien « Voir la publication ». | nouveau |
| S3c | Choix du mode d'envoi | Quand une Scène est choisie : « Envoyer la publication » (carte avec lien, comportement actuel) ou « Envoyer le média » (fichier joint qui garde `origin = {postId, type}` et affiche « Extrait de ma story du 2 déc. »). Défaut : la publication pour une story ou un réel, le média pour une image isolée. | nouveau |
| S4 | Pellicule | Grille PhotoKit / Photo Picker Android / `input file` web, état « accès limité » avec le bouton système pour élargir. | `RecentMediaStrip`, `MediaPermissionCoordinator` |
| S5 | Conversations | Liste de mes conversations (avatars, dernier média), puis grille des médias de celle choisie ; une recherche transverse s'appuie sur `GET /attachments/search`. Le contenu protégé (vue unique, éphémère, flouté) n'apparaît jamais. | `ConversationMediaHubView` |
| S6 | Bac de sélection | Vignettes ordonnées, retrait d'un geste, pastille d'origine (Scène, Pellicule, Conversation, Kernel), compteur et plafond de l'hôte (10 en conversation). | `ComposerAttachmentZone`, K20 |
| S7 | Avertissement de sortie du Kernel | Avant l'envoi d'un élément du Kernel : « Ce fichier quitte ton Kernel. Ton correspondant en recevra une copie. » + mention « chiffré de bout en bout » si la conversation l'est, « le serveur Meeshy pourra le lire » sinon. | nouveau |
| S8 | États | Vide par source, chargement (squelette, jamais de spinner sur cache non vide), hors ligne (cache affiché, Kernel indisponible hors ligne), erreur avec Réessayer. | K38 |

### 3.2 Kernel (N)

| Id | Vue | Contenu et états |
|---|---|---|
| N0 | Présentation (premier accès) | Ce qu'est le Kernel, la règle « personne ne peut récupérer ton code, pas même Meeshy », l'échelle d'échecs en clair, bouton Créer mon code. |
| N1 | Création du code | Pavé : 6 chiffres minimum, option « code alphanumérique » (recommandé). Saisie puis confirmation. Refus des codes triviaux (000000, 123456, date de naissance du profil). |
| N2 | Code créé | Rappel : pas de récupération, la destruction au 10e échec, où changer le code. |
| N3 | Ouverture | Pavé de code, points de saisie, nombre d'essais avant la prochaine pause (« encore 2 essais avant une pause d'1 h »), secousse et haptique d'échec. |
| N4 | Pause imposée | Compte à rebours (1 h, 12 h, 48 h), ce qui s'est passé, lien « Ce n'était pas moi : tout supprimer » (exige la ré-authentification du compte). |
| N5 | Dernier avertissement | Avant le 10e essai : écran plein rouge « Un échec de plus détruit définitivement ton Kernel ». Saisie possible, ou Annuler. |
| N6 | Kernel détruit | « Ton Kernel a été détruit le … à … après 10 échecs. » Bouton Recréer un Kernel. |
| N7 | Accueil du Kernel ouvert | Quatre catégories (Images, Vidéos, Documents, Musique) avec compte et cadenas pour celles qui ont leur propre code ; « Récents » en dessous ; bouton Ajouter ; verrouillage manuel. |
| N8 | Catégorie | Grille (images, vidéos) ou liste (documents avec type et taille, musiques avec durée et lecture). Sélection multiple, Envoyer, Exporter, Supprimer. |
| N9 | Code de catégorie | Même pavé que N3, titré par la catégorie. Un code faux ne se compte pas (L2) ; « Code oublié » redemande celui du Kernel (#26902). |
| N10 | Visionneuse | Image, vidéo, PDF, lecture audio, aperçu de texte ; zip : liste du contenu, pas d'extraction automatique. Rien n'est écrit en clair sur le disque. |
| N11 | Ajouter au Kernel | Depuis pellicule, Fichiers, appareil photo ; choix de la catégorie (déduite du type, modifiable) ; option « supprimer l'original de la pellicule ». Progression du chiffrement puis de l'envoi. |
| N12 | Réglages du Kernel | Changer le code, code propre par catégorie (interrupteur + création), verrouillage automatique (immédiat, 1 min, 5 min), position GPS dans les alertes (désactivée par défaut), journal des tentatives, Détruire maintenant. |
| N13 | Journal des tentatives | Liste datée : succès et échecs, appareil, ville, IP partielle. |
| N14 | Destruction volontaire | Saisie du mot « SUPPRIMER » puis ré-authentification du compte (mot de passe ou 2FA). |
| N15 | Ajout depuis une conversation | Menu d'une pièce reçue : « Garder dans mon Kernel » (déchiffrée localement, rechiffrée sous la clé du Kernel). |
| N16 | Composer : Garder dans mon Kernel | Troisième destination du menu de publication, à côté de Publier et Envoyer. |

### 3.3 Courriels et page web (E)

| Id | Déclencheur | Contenu |
|---|---|---|
| E1 | 3e échec | « 3 essais ratés pour ouvrir ton Kernel » ; heure (fuseau de l'utilisateur), ville et pays, appareil (modèle, système, version de l'app, navigateur), IP ; pause d'1 h. |
| E2 | 5e échec | E1 + **bouton Tout supprimer maintenant** + conseil ; pause de 12 h. |
| E3 | 7e, 8e échec | E2 ; pause de 48 h. |
| E4 | 9e échec | E3 + « le prochain échec détruira définitivement ton Kernel ». |
| E5 | Destruction (10e échec, ou volontaire) | Date, heure, cause, appareil ; « tu peux recréer un Kernel vide ». |
| W1 | Page « Tout supprimer maintenant » | Ouverte par le lien des mails : exige d'être connecté au compte et son mot de passe (#26091), récapitule les tentatives, bouton Détruire. Le lien seul ne détruit rien. |

## 4. Politique d'échecs

Un **seul compteur d'échecs consécutifs par coffre**, remis à zéro par toute ouverture réussie du Kernel. Le code d'une catégorie n'y touche pas (L2). Il vit sur le serveur, donc vaut pour tous les appareils.

| Échec n° | Effet | Courriel | Prochain essai possible |
|---|---|---|---|
| 1, 2 | aucun | non | immédiat |
| 3 | pause | E1 | +1 h |
| 4 | aucun | non | immédiat |
| 5 | pause | E2 (proposition de tout supprimer) | +12 h |
| 6 | aucun | non | immédiat |
| 7 | pause | E3 | +48 h |
| 8 | pause | E3 | +48 h |
| 9 | pause | E4 (dernier avertissement) | +48 h |
| 10 | **destruction totale et remise à zéro** | E5 | Kernel à recréer |

Calculs (vérifiés) : il faut au minimum 1 + 12 + 48 + 48 + 48 = **157 h, soit 6 j 13 h**, pour atteindre la destruction ; un attaquant dispose de **9 essais** au total, soit environ une chance sur 111 111 de deviner un code à 6 chiffres (9 / 1 000 000 = 0,0009 %) et 0,09 % pour 4 chiffres, d'où le minimum de 6 chiffres. Si L1 est tranchée à 9 : 109 h et 8 essais.

L'échelle est une fonction pure unique, `kernelAttemptPolicy(consecutiveFailures) → { lockFor, email, destroy }`, écrite dans `packages/shared` avec ses vecteurs JSON rejoués par Swift et Kotlin (même patron que les `*.vectors.json` du kit).

## 5. Sécurité et cryptographie

### 5.1 Ce que le serveur sait et ne sait pas

Le serveur sait : qu'un Kernel existe, son état, le compteur d'échecs, le nombre d'éléments par catégorie, leur taille, leurs dates. La base ne garde de la taille qu'un palier, mais les parts sont stockées telles quelles : qui lit le stockage (hébergeur, sauvegarde, disque volé) connaît la taille exacte de chaque fichier. Il ne sait pas : le code, les noms de fichiers, les types exacts, les vignettes, le contenu.

### 5.2 Pourquoi le code ne peut pas être une simple clé locale

Si le code dérivait seul la clé (Argon2 sur l'appareil), quiconque copie les fichiers chiffrés pourrait essayer les 1 000 000 codes hors ligne, sans jamais toucher au compteur : la politique d'échecs serait décorative. Le code doit donc **exiger la participation du serveur à chaque essai**, sans que le serveur l'apprenne.

C'est exactement ce que fait **OPAQUE** (RFC 9807, IRTF, juillet 2025), un échange de clé authentifié par mot de passe : le client et le serveur calculent ensemble une `export_key` à partir du code et d'une clé OPRF que seul le serveur détient. Le serveur ne voit jamais le code ; le client ne peut rien calculer sans le serveur ; chaque essai passe donc par le compteur.

### 5.3 Hiérarchie des clés

```
code ──OPAQUE (serveur : clé OPRF en KMS)──▶ export_key ──HKDF──▶ KEK
KEK  ──AES-256-GCM──▶ MK  (clé maîtresse du Kernel, 256 bits, tirée sur l'appareil)
MK   ──▶ CK_catégorie (héritée : enveloppée par MK)
          ou  HKDF(MK ‖ export_key_catégorie) (code propre), plus une copie enveloppée par MK seule : le code du Kernel suffit à remplacer celui de la catégorie (#26902)
CK   ──▶ DEK_élément (aléatoire, une par fichier)
DEK  ──▶ contenu en segments AES-256-GCM de 1 Mio + manifeste chiffré (nom, type, dimensions, durée, vignette)
```

- **Changer le code** = nouvel enregistrement OPAQUE + nouvel enveloppement de MK ; aucun fichier n'est rechiffré.
- **Code de catégorie identique au code du Kernel** : il garde son propre enregistrement OPAQUE et son propre sel, donc sa propre clé.
- **Détruire** = effacer d'abord les enregistrements OPAQUE et les clés enveloppées (effacement cryptographique, instantané), puis les fichiers.
- Primitives natives partout : CryptoKit (iOS), `javax.crypto` (Android), WebCrypto (web). OPAQUE vient d'une seule implémentation, `opaque-ke` (Rust) : liée par UniFFI en Swift et Kotlin, en WebAssembly pour le web et le gateway (`@serenity-kit/opaque` en est la version compilée). Une seule source de vérité cryptographique, plus des vecteurs de test communs.

### 5.4 Limites à dire au porteur

- Un opérateur qui détiendrait à la fois la base **et** la clé OPRF pourrait essayer les codes hors ligne. D'où : clé OPRF dans un KMS ou HSM séparé de la base, et code de 6 chiffres minimum (alphanumérique recommandé). Une garantie contre un opérateur malveillant demanderait des enclaves matérielles (modèle Signal SVR, trousseau iCloud) : hors périmètre de ce premier jet.
- Les sauvegardes de la base gardent des clés enveloppées jusqu'à leur expiration : la destruction est effective sur les sauvegardes à la fin de leur durée de rétention, qu'il faut documenter.
- Le Kernel ne s'ouvre pas hors ligne (le serveur doit participer). Le contenu déjà déchiffré pendant la session reste lisible jusqu'au verrouillage automatique.
- Aucune biométrie en v1 : Face ID qui ouvrirait le coffre contournerait la règle « le code est la clé ». À rouvrir comme option si le porteur le souhaite.
- Protection d'écran : vignette de l'app masquée dans le sélecteur d'apps, contenu flouté pendant une capture ou un enregistrement d'écran (iOS), `FLAG_SECURE` (Android), `Cache-Control: no-store` et exclusion du service worker (web).
- Un élément envoyé hors du Kernel en quitte la protection (S7). Dans une conversation non chiffrée de bout en bout, le serveur le voit.

## 6. Backend (gateway)

### 6.1 Modèles Prisma (Mongo)

| Modèle | Champs principaux |
|---|---|
| `KernelVault` | `userId @unique`, `state` (`ACTIVE`, `DESTROYING`, `DESTROYED`), `epoch`, `opaqueRecord`, `wrappedMasterKey`, `cryptoVersion`, `codeChangedAt` |
| `KernelCategoryKey` | `vaultId`, `category` (`IMAGE`, `VIDEO`, `DOCUMENT`, `AUDIO`), `mode` (`INHERITED`, `OWN_CODE`), `wrappedKey`, `opaqueRecord?`, `epoch` |
| `KernelItem` | `vaultId`, `category`, `storageKey`, `cipherSize`, `encryptedManifest`, `wrappedDek`, `state` (`PENDING`, `COMMITTED`), `clientItemId` (idempotence), `createdAt` |
| `KernelAttemptLedger` | `vaultId @unique`, `consecutiveFailures`, `lockedUntil`, `pendingLoginId`, `pendingExpiresAt`, `lastFailureAt` |
| `KernelDestroyToken` | `tokenHash`, `vaultId`, `expiresAt`, `usedAt` |

Les tentatives sont journalisées dans le `SecurityEvent` existant (`KERNEL_UNLOCK_FAILED`, `KERNEL_LOCKED`, `KERNEL_DESTROYED`…) avec IP, user-agent, empreinte d'appareil et géolocalisation : c'est la source du journal N13 et des mails.

### 6.2 Routes (`/me/kernel`)

| Route | Rôle |
|---|---|
| `GET /me/kernel` | état, verrou en cours, essais restants avant la prochaine pause, modes des catégories ; aucun secret |
| `POST /me/kernel/setup/start`, `/finish` | enregistrement OPAQUE, dépôt de MK enveloppée |
| `POST /me/kernel/unlock/start` | `423` si en pause ; sinon **compte l'échec d'avance** et rend le message OPAQUE KE2 |
| `POST /me/kernel/unlock/finish` | succès pour le Kernel : remet le compteur à zéro ; rend les clés enveloppées et un jeton de session Kernel (15 min glissantes, lié à la session de l'appareil) |
| `PUT /me/kernel/code`, `PUT /me/kernel/categories/:c/code` | changer le code, activer ou retirer un code de catégorie (session Kernel requise) |
| `POST /me/kernel/items` → TUS → `POST /me/kernel/items/:id/commit` | dépôt en deux temps, réutilise `routes/uploads/tus-*` et `MediaStorage` sous un préfixe `kernel/` |
| `GET /me/kernel/items?category&cursor`, `GET /me/kernel/items/:id/blob`, `DELETE /me/kernel/items/:id` | lister (manifestes chiffrés), télécharger, supprimer ; jeton de session Kernel exigé |
| `POST /me/kernel/destroy` | destruction volontaire : ré-authentification du compte |
| `POST /kernel/destroy/confirm` | page W1 : jeton du mail + session du compte + mot de passe du compte (#26091) |
| `GET /me/media-library?source=scenes&kind=story|reel|post` | **nouvelle** route de la source Scènes : les `PostMedia` de l'appelant, aplatis, chacun avec `postId`, type et date |

Événement socket `kernel:state` (verrouillé, détruit, code changé) : chaque appareil efface ses caches et ses clés en mémoire.

### 6.3 Cohérence

- **Un essai à la fois par coffre.** `unlock/start` pose `pendingLoginId` par une mise à jour atomique conditionnelle (`lockedUntil <= now` et aucun essai en cours non expiré) et, pour le code du Kernel, incrémente le compteur dans la même écriture. Interrompre l'échange avant `finish` ne rend donc aucun essai gratuit, et deux appareils ne peuvent pas deviner en parallèle.
- **Une seule fonction décide** de la pause, du mail et de la destruction (`kernelAttemptPolicy`, § 4) ; le gateway l'applique, les clients ne font que l'afficher.
- **Destruction idempotente** : `ACTIVE → DESTROYING` (effacement des clés dans la même écriture) → balayage des fichiers (même patron que `OrphanMediaCleanupService`) → `DESTROYED` → E5 → `kernel:state`. Un redémarrage reprend au balayage.
- **Dépôts orphelins** : un `KernelItem` `PENDING` de plus de 24 h est balayé.
- **Rétrocompatibilité** : routes et modèles neufs ; un ancien client ne voit pas l'onglet Kernel et continue de fonctionner. Rien n'est retiré.
- **Pas d'effet sur le compte** : le verrou du Kernel ne verrouille jamais la connexion au compte (`LoginAttemptService` reste séparé).

## 7. Découpage en kit

Le sélecteur est composé de pièces du kit existant, plus six pièces nouvelles, chacune avec sa fiche `Kxx`, ses vecteurs et ses images sur les trois plateformes (K00 § 8).

| Pièce | Rôle | Réutilise |
|---|---|---|
| **K56 MeeshySourceSheet** | la feuille Sources : crans, segmenté des sources, bac, bouton Envoyer ; l'hôte lui passe `sources`, `genres`, `plafond`, `mode` (`multiple`, `image-unique`) | K15 AnchoredSheet, K03 Segmented, K04 ChipRow |
| **K57 MeeshyPinPad** | saisie de code : points, pavé, alphanumérique, secousse, haptique, annonce VoiceOver des essais restants | K23 SelectionFeedback |
| **K58 MeeshyLockoutCard** | compte à rebours, explication de l'échelle, action dangereuse | K14 StatusCapsule, K46 Note |
| **K59 MeeshySealedTile** | tuile d'un élément chiffré : déchiffre sa vignette à l'affichage, jamais sur disque | K49 MediaGrid, K38 Skeleton |
| **K60 MeeshyOriginBadge** | pastille d'origine (story, réel, publication, conversation, Kernel) qui mène à la source | K41 Badge |
| **K61 MeeshyDestructiveConfirm** | confirmation par mot tapé puis ré-authentification | K08 Field, K40 Button |

Côté données, un contrat commun `MediaSource` (TS dans `packages/shared`, miroirs Swift et Kotlin) : `id`, `isAvailable(host)`, `page(cursor, filtres)`, `resolve(item) → fichier local ou référence`. Chaque source (Scènes, Pellicule, Conversations, Kernel) l'implémente ; la feuille ne connaît que le contrat.

Emplacements proposés : `packages/MeeshySDK/Sources/MeeshyUI/Kit/` et un module `MeeshyKernel` (crypto, client des routes) dans `MeeshySDK` ; `apps/android/feature/kernel` et `:sdk-ui` pour le kit ; `apps/web/src/components/kit/` et `apps/web/src/lib/kernel/`.

## 8. Ordre de réalisation proposé (iOS d'abord)

1. Décisions L1 à L6 tranchées ; revue de § 5 par l'agent `crypto-e2ee` puis `auditeur-adversarial` (lot de cryptographie).
2. `kernelAttemptPolicy` + vecteurs (shared) ; modèles et routes Kernel au gateway avec tests ; liaison `opaque-ke`.
3. iOS : K56 feuille Sources avec Pellicule et Conversations (gain immédiat, sans Kernel).
4. iOS : source Scènes + route `media-library` + mode d'envoi S3c.
5. iOS : K57 à K59, K61 et vues N0 à N16.
6. Courriels E1 à E5 et page W1.
7. Web puis Android, à l'iso d'iOS.

## 9. Performance et accessibilité (dimensions 2, 4, 5)

- Grille paresseuse, vignettes ThumbHash pour Scènes et Conversations, cache d'abord ; vignettes du Kernel déchiffrées à la demande dans un cache mémoire borné, effacé au verrouillage.
- Chiffrement et déchiffrement en flux par segments de 1 Mio : mémoire constante, même pour une vidéo de plusieurs Go.
- Pavé de code : cibles de 44 pt, VoiceOver annonce « chiffre saisi » sans le chiffre, et le nombre d'essais restants ; le compte à rebours est lu à la demande, jamais en boucle.

## 10. Hors périmètre de ce premier jet

Partage d'un dossier du Kernel avec un proche, sauvegarde ou export du Kernel, biométrie, enclave matérielle côté serveur, quotas chiffrés (le quota de stockage est un choix produit à trancher).

## 11. Questions au porteur

1. L1 : destruction au 9e ou au 10e échec ?
2. L2 : tranché le 2026-12-31 (#26902) : seul le code du Kernel se compte.
3. Quota de stockage du Kernel par utilisateur.
4. Biométrie en option dans une v2, oui ou non ?

## 12. Issues à ouvrir (milestone proposé : « Je garde mes contenus privés dans un coffre que personne d'autre ne peut ouvrir »)

- Une seule feuille donne accès à la pellicule, à mes Scènes et aux médias de mes conversations (iOS).
- Un média de story, réel ou publication s'envoie avec sa référence.
- Le gateway compte chaque essai d'ouverture du Kernel et applique l'échelle 3 / 5 / 7 / 10.
- Le Kernel chiffre sur l'appareil et le serveur ne voit jamais le code (OPAQUE).
- Une catégorie du Kernel peut demander son propre code.
- L'utilisateur reçoit les alertes E1 à E5 et peut tout supprimer depuis le mail.
- Pièces du kit K56 à K61 (une issue par pièce et par plateforme).
- Décisions produit L1 à L6 (`décision-produit`).

## 13. Destinations : publier, envoyer, enregistrer (ajout du 2026-12-04)

Le sélecteur dit **d'où** vient un média ; il faut le même soin pour **où il part**. Une sélection faite dans la feuille Sources (S2) se termine par une barre de quatre destinations, toujours dans le même ordre, chacune avec sa couleur :

| Destination | Couleur | Ce qui existe déjà | Ce qui change |
|---|---|---|---|
| **Envoyer** | indigo (accent de marque) | Transférer : `MessageForwardService`, `Features/Share/ShareSheet*` (« Ce qui part », pièce n sur m) ; web `send-sheet*.tsx` | La feuille d'envoi reçoit une sélection multi-sources, pas seulement des messages ; chaque pièce garde sa pastille d'origine (K60). |
| **Publier** | corail | « Créer » depuis un message (`MediaComposerDoor`, origine `.transmitted`) ; publier une pièce reçue d'une autre app (`ShareComposeDoor`, vue 2a : Story, Publication, Réel quand la composition qualifie) | La même porte s'ouvre depuis la feuille Sources, avec toute la sélection en graine. Le composer de publication gagne les sources Scènes, Conversations et Kernel (aujourd'hui : photothèque système, 10 éléments, et caméra). Le web n'a pas encore « Créer » depuis une pièce. |
| **Garder** (Kernel) | violet | rien | Nouveau (§ 3.2, N11, N15, N16). |
| **Enregistrer** | sarcelle | `MediaSaveFlowHost` + `MediaSaveCoordinator` : une seule feuille Photos, Fichiers, Partager ; enregistrement auto des médias reçus (`ReceivedMediaAutoSaver`) ; web `media.viewer.save` ; Android `GalleryImageSaver` | Enregistrement **en lot** depuis la sélection et depuis l'écran Médias d'une conversation (aujourd'hui une pièce à la fois) ; « Kernel » apparaît comme destination de la même feuille ; un seul retour (toast) pour le lot : « 12 éléments enregistrés dans Photos ». |

Règles :
- **Une destination n'apparaît que si elle peut agir** (Loi 4) : pas de Publier pour un document seul, pas d'Enregistrer dans Photos pour un PDF, pas d'Envoyer pour un contenu protégé (vue unique, éphémère).
- **Les droits d'origine suivent le média** : un média reçu en vue unique ne s'enregistre, ne se publie et ne se garde jamais ; une Scène d'un ami ne se publie pas comme la sienne (elle se partage en référence).
- **Le chemin nominal tient en deux gestes** : choisir, puis toucher la destination. Les options (format, audience, dossier) ont des défauts justes et restent repliées.

### Design : sobre et coloré

Fond clair neutre (ou sombre du thème), cartes blanches, texte noir doux, et **la couleur réservée aux quatre destinations** : une pastille pleine par destination, un liseré de la même couleur sur ce qui est sélectionné pour elle, rien d'autre de coloré. Pas de dégradé, pas d'ombre lourde. Les couleurs diffèrent aussi en luminosité (lisibles en daltonisme) et passent 4,5:1 avec leur texte. Planche D (artboard « Destinations »).

## 14. Ce qui manque encore (relevé du 2026-12-04)

**Dans l'application actuelle**
1. Une porte unique vers les sources : la pellicule est dans le composer, mes Scènes dans la fiche d'un proche, les médias de conversation dans la fiche de la conversation.
2. Choisir dans les médias de **toutes** ses conversations depuis le composer (la route `GET /attachments/search` existe, aucune vue ne l'emploie dans le composer).
3. Envoyer le **média** d'une Scène avec sa référence (on n'envoie que la carte-lien).
4. Composer une publication à partir de médias de conversations, de Scènes ou du Kernel (seulement photothèque et caméra aujourd'hui).
5. Enregistrer en lot (une pièce à la fois aujourd'hui).
6. Web : « Créer » une publication depuis une pièce de conversation (présent sur iOS, absent du web).
7. Un coffre privé : rien n'existe.

**Dans ce premier jet**
1. Les décisions L1 à L6 (§ 0) et les questions du § 11 (quota, biométrie).
2. La revue cryptographique (agents `crypto-e2ee` puis `auditeur-adversarial`), puis un audit tiers avant la production.
3. Les fiches détaillées K56 à K61 (API, états, vecteurs) au format du kit.
4. Les textes dans les 7 langues et les gabarits HTML des courriels E1 à E5.
5. La politique de rétention des sauvegardes (effet de la destruction sur les sauvegardes, § 5.4).
6. Le chemin Android et web détaillé (ce jet décrit iOS en premier).
7. La migration : aucune, tout est nouveau ; à confirmer par le relevé `schema-drift`.

## 15. Mouvement : le rebond d'apparition (aligné sur #21479)

Depuis #21479 (fusionnée dans `dev` le 2026-12-04), les composants **rebondissent en apparaissant et en disparaissant** : entrée sur le ressort `morph` (amorti 0,7, qui dépasse), sortie sur `rise` (0,86, plus sec), simple fondu court sous « Réduire les animations ». Les vues de cette conception l'emploient sans rien réécrire, par les points uniques déjà en place :

| Plateforme | Point unique |
|---|---|
| iOS | `View.meeshyPopTransition()` / `AnyTransition.meeshyPop` (MeeshyUI) |
| Android | `meeshyPopIn` / `meeshyPopOut` (`ReducedMotionTransitions.kt`) |
| Web | `layerMotion()` pour menus, toasts et bandeaux ; fenêtres centrées et confirmations |

| Rebondit | Reste en fondu (ou mouvement système) |
|---|---|
| S6 vignettes du bac de sélection, pastille de numéro de sélection, K60 pastille d'origine | voiles plein écran derrière S3c, S7, N14 |
| S7, N14, K61 fenêtres de confirmation centrées | feuille Sources K56 (crans du système), photothèque système |
| D1 les quatre pastilles de destination (apparition décalée de l'une à l'autre, dans l'ordre Envoyer, Publier, Garder, Enregistrer) | fonds d'écran et changement de segment |
| N3 bulle « Code incorrect », N4 carte de danger, D4 toast « 12 éléments enregistrés » | N5 écran rouge du dernier essai (fondu : un rebond y serait déplacé) |
| N7 cadenas d'une catégorie qui se déverrouille | contenu déchiffré du Kernel (apparition sans élan, pour ne pas attirer l'œil d'un tiers) |

Le pavé K57 garde sa **secousse d'échec** (distincte du rebond) ; sous « Réduire les animations », la secousse est remplacée par la couleur, l'haptique et l'annonce VoiceOver. Aucun nouveau jeton de mouvement n'est créé.

Sources externes : [RFC 9807, OPAQUE](https://www.rfc-editor.org/rfc/rfc9807.html) (juillet 2025) ; [opaque-ke](https://github.com/facebook/opaque-ke) ; [serenity-kit/opaque](https://github.com/serenity-kit/opaque) ; [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) (Argon2id).

## 16. Le panneau d'ajout (directive du 2026-12-06)

Cette conception est prolongée par [`../panneau-d-ajout-vue-finale.md`](../panneau-d-ajout-vue-finale.md) (#22411, milestone #322). La feuille Sources devient l'onglet **Meeshy** du panneau que déplie le (+), et le même panneau s'ouvre en feuille sur une scène. Trois amendements : N7 n'affiche plus de cadenas ; N12 ne règle plus le délai de verrouillage (on sort du Kernel, il se verrouille ; un dossier à code reste ouvert 1 min après qu'on en est sorti, tant qu'on est dans le Kernel) ; K56 `MeeshySourceSheet` devient `MeeshyAddPanel`. Tout le reste de ce document tient ; l'écran F de la nouvelle planche dit le sort de chaque idée.
