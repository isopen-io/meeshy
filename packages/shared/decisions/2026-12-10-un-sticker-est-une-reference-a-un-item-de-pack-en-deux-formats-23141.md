## 2026-12-10 : Un sticker voyage par référence à un item de pack, dans l'un de deux formats (#23141)

**Statut** : Accepté. Révisé le 2026-12-10 après l'étude de ce que font Telegram, Signal, WhatsApp, Discord, Slack, Apple, Android et KLIPY (sources en fin de document), et validé par le porteur le même jour (milestone #336). Les quatre choix du porteur du même jour sont gardés. Deux corrections, du même jour :

- **La dernière puce du § 7 est supplantée par la décision du porteur #23190.** Il n'y a ni avertissement dans l'app sur l'adresse IP que voit KLIPY, ni chargement au toucher : le GIF se charge normalement, E2EE compris, et l'information vit dans les conditions d'utilisation.
- **Le § 8 compte 200 gabarits, pas 12** (mesure du 2026-12-10). Les 31 qui ont des zones de texte deviennent des items à zones. Les 169 dont la légende est dessinée dans la langue du lecteur deviennent des items à variantes, dans les sept langues.

### Contexte

Le relevé du 2026-12-09 compte :
- sept identités concurrentes : `emoji`, gabarit nu, `mee.<id>`, `cat.<dossier>.<nom>`, `pack.<slug>.<clé>`, `stickerId`, et rien pour KLIPY ;
- cinq formats de fichier ;
- un PNG de 512 px téléversé à CHAQUE envoi.

Mesures du 2026-12-10 :
- **3 404 stickers** logiques, servis par **5 847 films `.lottie`** et **6 254 SVG**. « Moqueurs » est dessiné dans sept langues (448 films par langue) ;
- le catalogue pèse 154 Mo dans l'image web ;
- les films pèsent 6 Ko en médiane, 23 Ko au 95ᵉ centile et 76 Ko au plus.

Décisions du porteur du 2026-12-10 :
- Mee, Meo et Mee & Meo sont des PACKS, publiés par Meeshy et gratuits, comme les packs de décoration ;
- « Instant » et « duo » sont des choses qu'un pack contient ;
- un tiers doit pouvoir produire tout ce que Meeshy produit ;
- deux formats de base, et l'envoi par référence, y compris pour les stickers du clavier ;
- les gabarits deviennent des items Lottie à zones ;
- les stickers du catalogue encore sans film sont servis en WebP ;
- un Genmoji tapé dans une phrase part en message à part ;
- l'export vers le clavier du système est reporté (#23186) ;
- se documenter sur ce que font les autres plutôt que réinventer.

### 1. Ce qui est repris d'ailleurs

| Choix | Repris de | Pourquoi |
|---|---|---|
| Le message porte l'adresse du pack et de l'item, jamais l'image | Signal (`packId` + `stickerId`), Telegram (document du pack), Discord (`sticker_items`) | Un client qui a le pack ne télécharge rien. Signal ne télécharge pas un sticker d'un pack installé. |
| Une VERSION de pack est immuable. Modifier un pack publie une nouvelle version, et l'ancienne reste servie tant qu'un message la cite. | Signal (packs sans route de modification), WhatsApp (`image_data_version`), Telegram (l'ancien document reste dans le message) | La référence ne se brise jamais, et l'éditeur ne peut pas changer ce qu'un message a déjà montré. |
| Un repli textuel voyage avec chaque référence | Telegram (`alt` obligatoire), Discord (`<:nom:id>`), Apple (« ne jamais perdre le sens », `contentDescription`) | Un sticker introuvable s'affiche par son emoji et son titre, jamais par un trou. |
| L'identité d'un sticker de l'utilisateur se calcule sur la SOURCE, avant toute conversion | Signal (`data_hash_start`), Apple (`contentIdentifier`, « globally unique and stable ») | Deux conversions WebP du même Genmoji ne donnent pas forcément les mêmes octets. |
| La bibliothèque de l'utilisateur vit sur le serveur, par compte, avec une route « déjà connu ? » | Telegram (`getDocumentByHash`, référence serveur réutilisable depuis tout appareil) | Rien n'est retéléversé, même depuis un autre appareil. Chez Signal, la déduplication est locale à l'appareil, donc moins économe. |
| E2EE : aucune déduplication sur le clair côté serveur | WhatsApp (clé éphémère par média), Signal | Sinon le serveur apprendrait que deux personnes ont envoyé la même image. |
| Formats plafonnés et validés à la publication | Telegram (TGS : Lottie 512, 64 Ko, fonctionnalités en liste blanche), WhatsApp (WebP 512, 100 Ko fixe / 500 Ko animé) | Tout client sait tout rendre, et le téléchargement automatique reste léger. |
| KLIPY par référence, que le destinataire résout lui-même | Règles de KLIPY (aucune copie, aucun proxy) ; sa route `items?slugs=`, « ideal for… loading shared links » | WhatsApp, Signal et Telegram copient le GIF en MP4, ce que KLIPY interdit sans accord écrit. |
| **Ajout de Meeshy** : un item peut avoir une VARIANTE par langue, résolue par le Prisme du lecteur | Personne : les trois messageries figent le dessin de l'expéditeur | C'est le Prisme Linguistique appliqué aux stickers dessinés avec du texte (« Moqueurs »). |

### 2. Le vocabulaire : un mot, un sens

| Mot | Ce que c'est | Ce que ce n'est pas |
|---|---|---|
| **Éditeur** | Qui publie un pack (`PackPublisherRef`). Aujourd'hui, Meeshy pour tous les packs publics, et chaque utilisateur pour sa bibliothèque. | Un format, un genre |
| **Pack** | Un ensemble d'items d'un éditeur, dans le domaine `sticker` du moteur des packs (`content-pack.ts`) : slug, noms en sept langues, prix (`null` = gratuit). | Une famille de sticker. Mee, Meo, Mee & Meo et chaque dossier du catalogue sont des packs Meeshy comme les autres. |
| **Version** (`rev`) | Un état IMMUABLE d'un pack : la liste de ses items et de leurs actifs. C'est un entier croissant. | Une étiquette qu'on réécrit |
| **Item** | Un sticker d'une version de pack : clé, titre (sept langues), emoji de repli (`alt`), sens (humeur, mots-clés), variantes, capacités. | |
| **Variante** | Un actif de l'item pour une langue (`fr`, `en`…), ou `*` si le dessin ne dépend pas de la langue. Elle est adressée par son SHA-256. | Un autre item |
| **Actif** | Un fichier dans l'un des deux formats, adressé par son empreinte (`/api/v1/pack-assets/<sha16>.<ext>`), immuable, mis en cache sans expiration. | Une URL, un chemin |
| **Capacité** | Ce qu'un item SAIT faire, en propriétés indépendantes et cumulables. **Animé** : lu dans l'actif, jamais déclaré. **À zones de texte** : 0 à 3 zones que l'expéditeur remplit ; c'est ce qu'on appelait un Instant ou un gabarit. **Combinable** : une table de partenaires et de fusions ; c'est ce qu'on appelait un duo. | Un type exclusif. Un Instant Mee est un item du pack `mee` à zones ; un duo de tiers est un item combinable d'un pack de tiers. |
| **Référence** | Ce qu'un message, une scène ou une réaction transporte. | L'image |

### 3. Deux formats de base, plafonnés et validés à la publication

| Format | Pour quoi | Plafonds |
|---|---|---|
| **`.lottie`** (dotLottie) | Tout ce qui est DESSINÉ, fixe ou animé, avec zones de texte : Meeshy (Mee, Meo, Mee & Meo, catalogue, gabarits) et les illustrateurs tiers. | Toile de 512. 96 Ko au plus (nos films font 76 Ko au plus). Liste blanche de fonctionnalités Lottie, comme Telegram : ni expressions, ni image matricielle embarquée, ni ressource externe. |
| **`.webp`** | Toute IMAGE, fixe ou animée, avec transparence : bibliothèque de l'utilisateur, stickers du clavier, packs matriciels de tiers, et les 407 stickers du catalogue encore sans film. Un PNG, GIF, APNG, HEIC ou JPEG reçu est converti une fois, à l'ingestion. | 512 px de côté. 100 Ko en fixe, 500 Ko en animé (plafonds de WhatsApp). Ni EXIF, ni description, ni métadonnée. |

Le même validateur sert à Meeshy et aux tiers. Un pack Meeshy n'a aucun pouvoir qu'un tiers n'aurait pas : seuls l'éditeur et le prix les distinguent.

### 4. Les références

```ts
// Un item d'un pack publié (Meeshy, tiers).
type PackStickerRef = {
  kind: 'pack';
  pack: string;                    // slug : 'mee', 'meo', 'mee-et-meo', 'meeshy-fait-main', 'meeshy-gabarits', un slug de tiers…
  rev: number;                     // la version immuable vue par l'expéditeur
  key: string;                     // la clé de l'item dans cette version
  alt: string;                     // l'emoji de repli
  lang?: string;                   // la variante que l'expéditeur a vue, si l'item en a plusieurs
  slots?: Record<string, string>;  // les textes des zones
};
// Un sticker de la bibliothèque d'un utilisateur (fait main, clavier, autre app).
type UserStickerRef = { kind: 'user'; id: string; alt: string };
// Un emoji, dessiné par le système.
type EmojiStickerRef = { kind: 'emoji'; key: string };   // points de code en hexadécimal minuscule, séparés par « - »
// Un média d'un fournisseur qui garde ses fichiers.
type ProviderMediaRef = { kind: 'provider'; provider: 'klipy'; media: 'gif' | 'sticker'; slug: string; title: string; width: number; height: number };
```

- **Aucune empreinte dans le message.** La paire `(pack, rev)` est immuable, et son manifeste donne l'empreinte de chaque variante. La passerelle refuse une référence dont la version ou la clé n'existe pas. Le client vérifie l'empreinte de ce qu'il télécharge. *(Amendé le 2026-12-11, #23431 : dans une conversation CHIFFRÉE, le contenu scellé porte l'empreinte du manifeste cité, `stickerRevision` — voir § 6.)*
- **Une référence se lit contre son item** (`stickerRefMatchesItem`) : chaque texte de `slots` remplit une zone de l'item, de même clé, et tient dans la longueur de CETTE zone (`maxLength`, en unités UTF-16). Sinon le client qui la lit déchiffrée applique le repli. La lecture ne rejuge pas la mise en page : quand sa métrique change, une référence déjà admise se lit encore, et ce qui ne tient plus finit par « … » (`layoutStickerText`).
- **À l'envoi, elle loge aussi dans son item** (`stickerRefFitsItem`) : la mise en page partagée (`fitStickerText`) pose chaque texte entier dans sa zone, sans « … ». Sinon la passerelle refuse la référence ; un éditeur juge la saisie par la même fonction.
  - Ce que le code garantit : la mise en page partagée ne coupe aucun texte admis.
  - Ce qu'il ne garantit pas encore :
    - Le dessin peut découper un texte admis. La métrique ne majore pas la chasse des polices qui dessinent : un emoji compte 0,64 em quand Apple en dessine 1,44, et « Œ », « Ж » ou un chiffre en black dépassent aussi leur classe. Le texte entier voyage pourtant dans `content`. C'est #23214, à solder avant #23142, #23147, #23148 et #23149.
    - Ce que le dessin ne montre pas voyage aussi. Ce sont les caractères qui ne se voient pas (sélecteurs de variante, espaces sans chasse, liants) et les espaces qu'il resserre. Parmi eux, la loi des textes ne refuse aujourd'hui que les contrôles, les séparateurs de ligne, le formatage de sens et les balises hors d'un drapeau dessiné. Le reste est #23207.
- **Variante servie, par lecteur.** On suit la règle du Prisme : la première langue du prisme du lecteur que l'item sert gagne. À défaut, la variante de l'expéditeur (`lang`), puis la variante `*`. Jamais « la première variante trouvée ».
- **Textes recopiés dans `content`** (hors E2EE) : les textes des zones, la description d'un Genmoji et le titre de l'item. Ils sont ainsi traduits (Prisme), cherchables, résumés dans la notification et signalables. La description suit la loi d'un `alt` (`isFilledStickerText`, 100 unités UTF-16 au plus) : sinon rien n'est recopié.
- **Aucun autre champ ne passe.** L'admission copie la référence champ par champ.
- Le mouvement de décoration (`pulse`, `float`…) appartient à l'objet POSÉ sur une scène, jamais à la référence.

### 5. La bibliothèque de l'utilisateur et les stickers du clavier

- **Une bibliothèque par compte, sur le serveur** (`UserSticker`, #7938). Elle reçoit les stickers faits main, les stickers des claviers (Genmoji, Memoji, stickers de Photos ; `OnReceiveContentListener` et `commitContent` sur Android) et les images des autres apps.
- **L'identité d'une source se calcule sur le client, AVANT toute conversion** : `genmoji:<contentIdentifier>` pour un Genmoji, `sha256:<octets reçus>` pour tout le reste.
  - Sur Android, l'URI de contenu est temporaire : on copie les octets aussitôt et on ne la garde jamais.
  - `linkUri` et le libellé de `ClipDescription` sont des indices (repli, provenance), jamais une identité.
- **Échange en deux temps** : `POST /stickers/resolve { sourceKey }`.
  - Source connue : la réponse donne l'`id`, et aucun octet ne part.
  - Source inconnue : UN téléversement (WebP 512, métadonnées retirées), puis l'`id`.
  - Le même Genmoji envoyé cent fois, depuis n'importe quel appareil du compte, ne se téléverse qu'une fois.
- **L'`id` est opaque.** Il ne contient ni l'identifiant du compte, ni rien qui en dérive : un sticker transféré ne révèle pas son auteur.
- **Le HEIC d'origine d'un Genmoji reste sur l'appareil de l'auteur**, pour pouvoir le recopier dans le clavier. Sa description n'est publiée que comme `alt` et texte du message, jamais dans le fichier.
- **Sticker ou photo ?** On décide par la forme : transparence, taille ≤ 512 px, source clavier. Dans le doute, on propose « Garder comme sticker » plutôt que de décider en silence.
- **Supprimer un sticker de sa bibliothèque est une suppression logique** (`deletedAt`) : les messages déjà envoyés gardent leur rendu.

### 6. Le message, le cache, le chiffrement

- **Un message sticker est de type `sticker`.** Il porte UNE référence et AUCUNE pièce jointe. Envoyer un sticker de pack, un emoji ou un GIF KLIPY ne téléverse aucun octet.
- **Le cache client est indexé par empreinte, sans expiration.**
  - Un manifeste de version se télécharge une fois.
  - Mee, Meo et Mee & Meo sont un cache PRÉ-REMPLI à l'installation de l'app, pas une autre sorte de pack.
  - Synchroniser un pack inchangé coûte une requête, l'équivalent de `NotModified` chez Telegram.
- **Les replis s'empilent, sans spinner sur un cache non vide** : l'actif en cache, puis le téléchargement par empreinte, puis l'emoji `alt` et le titre avec « Sticker indisponible ». Un pack injoignable passe en erreur après trois essais, comme chez Signal.
- **On ne supprime jamais une version encore citée.** Retirer un pack le sort de la boutique, pas du stockage.
- **E2EE.**
  - La référence voyage dans la charge chiffrée.
  - Un item d'un pack PUBLIC se télécharge par son empreinte. Le serveur n'apprend que ce téléchargement, que le cache pré-rempli rend rare.
  - Dans une conversation chiffrée, un sticker de la bibliothèque voyage comme un blob chiffré avec sa propre clé (modèle WhatsApp). La bibliothèque garde le pointeur et la clé, pour le renvoyer sans le retéléverser.
  - Aucune déduplication sur le clair côté serveur.
  - **Le sticker scellé (amendé le 2026-12-11, E2 de #23142, #23431).** Dans une conversation chiffrée, la passerelle ne voit pas la référence et ne peut donc pas la prouver : le DESTINATAIRE la prouve. Le contenu chiffré (`e2eeContentV1`, `packages/shared/types/e2ee-content.ts`) gagne deux clés OPTIONNELLES : `sticker` (une référence `pack`, `emoji` ou `provider`, lue par `readStickerRef`, copie champ par champ) et, pour un pack seulement, `stickerRevision` — l'empreinte sha256 du manifeste de la version citée. **C'est l'exception à « aucune empreinte dans le message »** : sans elle, un serveur compromis servirait un autre manifeste sous le même `(pack, rev)`, et le destinataire n'aurait rien contre quoi le juger (l'équivalent de la `packKey` de Signal).
    - Le type extérieur ne change pas (`text`, `[Encrypted]`) : la passerelle ne voit ni que c'est un sticker, ni son texte. `text` scellé est le repli d'un ancien lecteur (l'`alt` et les textes des zones, le glyphe, ou le titre KLIPY).
    - La lecture est TOLÉRANTE : un sticker malformé, de genre `user` ou inconnu, ou un pack sans empreinte valide, tombe ; le message se lit par son `text`. Un genre futur ne rend jamais le message illisible.
    - Un sticker `user` garde le chemin d'aujourd'hui jusqu'à #10789 : scellé, il contournerait la règle d'accès de la bibliothèque.
    - Le destinataire vérifie : empreinte du manifeste égale à `stickerRevision`, item existant, `lang` servi, `stickerRefMatchesItem`, pack gratuit ; l'`alt` affiché est celui du manifeste. Sinon le repli : `text` sous « Sticker indisponible ».
    - **Aucune version de pack publiée ne se collecte** : une citation chiffrée est invisible au serveur.
    - Vecteurs : `fixtures/e2ee-content/sticker.vectors.json`, à part de `content.vectors.json`, resté identique à l'octet.
    - Ouvert, hors du modèle : le palier de remplissage (un sticker de pack passe au palier 1 024 quand un texte court reste à 256) et le canal auxiliaire du téléchargement d'un actif après remise. Relèvent d'un audit tiers (#3710).

### 7. KLIPY : par référence, jamais copié

- **Ce que KLIPY interdit** : stocker, copier, réhéberger ou relayer ses médias sans son accord écrit.
- **Ce qui part.** Un GIF ou un sticker KLIPY part comme une `ProviderMediaRef` : slug, titre, dimensions. Ni URL, ni fichier, ni `customer_id` de l'expéditeur. L'expéditeur signale l'envoi (`share/{slug}`).
- **Le panneau la construit par `providerMediaRef`**, sur ce que sert KLIPY. Le slug ne se réécrit jamais : fait des caractères non réservés d'une adresse, 200 au plus, sinon le média n'est pas proposé. Le titre se normalise et se coupe à 140 unités, suivi de « … ». Le grand côté se ramène à 4 096 px.
- **Ce que fait le destinataire.** Il résout lui-même, avec la clé de sa plateforme (#22989) : `items?slugs=`, regroupés. Il charge le rendu adapté directement depuis `static*.klipy.com`.
- **Quand le GIF manque** (retiré, fournisseur fermé comme Tenor le 30 juin 2026, ou hors-ligne) : une carte à la bonne taille avec son titre et « GIF indisponible ». Jamais une bulle vide.
- **Défaut de conformité à corriger dans ce chantier.** Aujourd'hui, iOS (`KlipyGifPayload.data(of:)`) et le web (`gifFileOf`) téléchargent le GIF puis le renvoient en pièce jointe, donc le réhébergent.
- **En E2EE**, chaque destinataire qui affiche le GIF révèle son adresse IP à KLIPY. L'avertissement de #22989 s'étend donc au destinataire. Charger le GIF seulement au toucher est une décision produit ouverte. *(Supplantée par #23190 : voir le statut.)*

### 8. Une seule source, trois miroirs ; transition ; migration

- **Une seule source.**
  - `packages/shared/types/sticker-ref.ts` porte les quatre références, leur lecture, la clé d'un emoji, la résolution de variante, la confrontation d'une référence à son item, le constructeur d'une référence de fournisseur et les slugs réservés (`user`, `emoji`, `klipy`, refusés à tout tiers par `isReservedPackSlug`).
  - Les vecteurs écrits à la main dans `packages/shared/fixtures/sticker-ref/` sont rejoués à l'identique par le web, `MeeshySDK` et `apps/android`.
- **Les gabarits** (`StickerTemplateCatalog`, 12 entrées) deviennent des items `.lottie` à zones du pack `meeshy-gabarits`, mis en page par `layoutStickerText`, la même loi que les Instants. *(La mesure en compte 200, dont 169 à variantes : voir le statut.)*
- **Les 407 stickers du catalogue encore sans film** sont servis en `.webp` rendu depuis leur SVG. Le SVG ne voyage plus et quitte l'image web avec le reste du catalogue (#23145).
- **La migration.** UNE migration réécrit `Message.metadata.sticker` en référence : version courante du pack, `alt` existant, `stickerId` → `UserStickerRef`.
  - La table des anciennes identités vit dans la passerelle seulement.
  - La migration est idempotente. Ce qu'elle ne sait pas réécrire, elle le compte, jamais en silence.
  - Elle se joue d'abord en staging. En PRODUCTION, elle attend le feu vert du porteur et une sauvegarde vérifiée.
  - Pas de rétrocompatibilité côté client (décision du 2026-12-09) : une version minimale invite à mettre à jour.

### 9. Le transport de la référence (#23142, premier lot)

- **La référence voyage DANS le champ `sticker`** (`MessageSticker.ref`), jamais dans un champ racine de plus. Les trois transports (REST, `message:send`, `message:send-with-attachments`), le refus en clair d'une conversation chiffrée (#13113), la relecture de la base et chaque surface de lecture la portent ainsi sans un site de plus. Quand la migration aura retiré le descripteur hérité, `sticker` ne portera plus que `ref`.
- **La passerelle n'admet que ce qu'elle sait prouver** (`stickerRefAdmission.ts`, amendé le 2026-12-11 par le lot G4 de #23142). L'emoji se prouve par sa clé. Une référence de pack, par le manifeste de sa version : l'item existe, `alt` est réécrit depuis lui, `lang` est une de ses variantes, les textes logent dans leurs zones ; un pack payant est refusé tant que la possession ne se lit pas. Un sticker de bibliothèque, par sa ligne : existant, non retiré par la modération, et cité par son propriétaire ou par quelqu'un qui le voit déjà par une citation, jamais par un ex-membre qui a gardé l'identifiant. Un média KLIPY, par sa forme (slug, titre, dimensions, aucune URL). Malformée ou non prouvée, la référence rejette l'envoi. Une référence de pack, de bibliothèque ou de fournisseur que le client pose sans passer par cette admission n'est jamais écrite.
- **Un ancien lecteur lit le descripteur hérité, que la passerelle remplit** : pour une référence d'emoji, elle y projette le glyphe. Un emoji hérité qui désignerait un AUTRE emoji, ou une référence d'emoji posée sur un gabarit, des textes ou un sticker de bibliothèque, rejette le sticker, et l'emoji hérité écrit est toujours le glyphe de la référence (jamais la variante texte FE0E envoyée par le client). **Une référence est tout le sticker** : posée avec des pièces jointes, une copie de pièces ou un transfert, le message est refusé (`STICKER_REF_WITH_PIECES`, `MessageValidator`, les trois transports). L'ancien et le nouveau lecteur voient ainsi la même chose.
- **Le type de message `sticker`** (amendé le 2026-12-11, G4) est posé par la passerelle sur un message dont la référence de pack, de bibliothèque ou de fournisseur a été admise ; une référence d'emoji garde son type d'avant. Un client qui déclare `sticker` sans référence est refusé. Il n'attend pas le plancher de version, parce que l'ancien lecteur n'en souffre pas : iOS et Android lisent un type inconnu comme du texte (`MessageType.served`, une chaîne en Kotlin), et dessinent le descripteur hérité.
- **Ce que l'ancien lecteur dessine** (G4) : un lecteur qui ne connaît pas `ref` jette un descripteur sans gabarit, emoji ni bibliothèque (`MessageSticker.ifWireWorthy`), ce qui ferait une bulle vide. La passerelle projette donc l'`alt` d'une référence de pack ou de bibliothèque dans l'`emoji` hérité (`legacyEmojiOf`, 16 unités au plus), et le titre d'un média KLIPY devient le texte du message. Ni l'un ni l'autre ne survit au plancher : quand la migration (G5b) aura retiré le descripteur hérité, `sticker` ne portera plus que `ref`.

### Conséquences

- Un sticker envoyé coûte quelques dizaines d'octets au lieu d'un PNG de 512 px.
- Un actif se télécharge une fois par appareil, quel que soit le nombre de messages qui le citent.
- Les stickers du clavier ne se téléversent qu'une fois par compte.
- L'image web et la coque perdent 154 Mo.
- Un tiers produit avec le même format que Meeshy.
- Un lecteur voit les stickers à texte dans sa langue.

### Sources

- **Telegram** : https://core.telegram.org/api/stickers, https://core.telegram.org/api/files, https://core.telegram.org/api/file-references, https://core.telegram.org/stickers, https://core.telegram.org/api/custom-emoji, https://core.telegram.org/method/messages.getDocumentByHash
- **Signal** :
  - Signal-Android : `SignalService.proto`, `AttachmentTable.kt`, `AttachmentUploadJob.kt`, `KeyboardUtil.kt` ;
  - Signal-Server : `StickerController.java` ;
  - Signal-Desktop : `Stickers.preload.ts`, `sticker-creator/` ;
  - https://signal.org/blog/make-privacy-stick/
- **WhatsApp** : https://www.whatsapp.com/security/WhatsApp-Security-Whitepaper.pdf, https://github.com/WhatsApp/stickers (README Android et iOS) ; protobuf non officiel (Baileys, whatsmeow)
- **Discord, Slack** : https://docs.discord.com/developers/resources/sticker, https://docs.discord.com/developers/reference, https://docs.slack.dev/reference/block-kit/block-elements/emoji-element
- **Apple** : https://developer.apple.com/documentation/uikit/nsadaptiveimageglyph, WWDC24 10220, WWDC25 280
- **Android** : https://developer.android.com/develop/ui/views/receive-rich-content, https://developer.android.com/reference/android/view/inputmethod/InputContentInfo
- **KLIPY** : https://docs.klipy.com/integration-requirements, https://docs.klipy.com/gifs-api/gifs-items-api, https://docs.klipy.com/gifs-api/gifs-share-trigger-api, https://docs.klipy.com/attribution
- **GIPHY, Tenor** : https://developers.giphy.com/docs/api/best-practices/, https://developers.google.com/tenor/guides/api-terms
