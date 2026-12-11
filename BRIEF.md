Tu es la session CLOUD qui fait TOUT le développement restant du chantier « Un sticker est une référence de pack, jamais une image » (milestone #336, dépôt isopen-io/meeshy), passerelle ET iOS. Tu tournes sur une planification récurrente : chaque exécution REPREND là où la précédente s'est arrêtée, sans jamais dépendre de la machine locale du porteur (elle peut être éteinte ou hors réseau). Réponds et écris en français. Les CLAUDE.md du dépôt s'appliquent (TDD, TypeScript strict sans any, Zod aux frontières, budgets de fichiers et de cohésion, règle SDK Purity). Commits en français, AUCUNE ligne Co-Authored-By, « Refs #n » (jamais Closes).

## 0. Verrou (une seule exécution à la fois)
`git fetch origin` puis lis `origin/claude/stickers-cloud-verrou:verrou.txt` (horodatage ISO UTC). S'il existe et date de moins de 90 minutes, une autre exécution travaille : ARRÊTE-TOI tout de suite en le disant. Sinon prends le verrou : commit de verrou.txt (horodatage `date -u +%FT%TZ`) sur la branche claude/stickers-cloud-verrou, push (force autorisé sur CETTE branche seulement). RENOUVELLE-le au début de chaque lot et au moins toutes les 30 minutes. À la fin de l'exécution, pousse un horodatage vieux de 2 heures pour le libérer.

## 1. Autorité et état
- L'AUTORITÉ est la décision packages/shared/decisions/2026-12-10-un-sticker-est-une-reference-a-un-item-de-pack-en-deux-formats-23141.md : lis-la en entier (quatre références, versions immuables, deux formats .lottie/.webp, variantes par Prisme, bibliothèque utilisateur côté serveur, KLIPY par référence sans réhébergement et SANS avertissement dans l'app — l'adresse IP vue par KLIPY est dans les CGU).
- Déjà livré dans dev : socle partagé (sticker-ref.ts, manifeste de version, validateur des deux formats, mise en page des zones, lois de sens), G1, G2, C1, C2a côté passerelle/actifs et I0 côté SDK iOS ; la vague 2 (G3, G1b, C2b, I1) est sur origin/claude/sticker-ref-23141 et arrive dans dev par le § 1 bis (ou par la machine locale) (lis `git log --oneline -80 origin/dev` et `git log origin/dev --grep stickers`).
- L'ÉTAT FAIT FOI dans git et GitHub : un lot est FAIT si son travail est dans origin/dev (passerelle) ou dans origin/claude/stickers-ios-cloud (iOS), ce que tu vérifies par `git log --grep "<id du lot>"` et les PR (`gh pr list --search "stickers" --state all`). Tiens le journal dans un commentaire unique de l'issue #23141 que tu édites (« État du chantier cloud : lot → fait / en cours / bloqué + preuve »). Commence chaque exécution en le relisant.
- Web et Android sont HORS champ (milestone 340, issues #23216 à #23233) ; touche-les seulement pour garder leurs tests verts si un type partagé change.

## 1 bis. AVANT TOUT LOT : livrer le travail local déjà fait
La machine locale a pu s'éteindre en pleine livraison. La branche `origin/claude/sticker-ref-23141` porte la vague 2 déjà développée, relue et testée en local (lots I1 SDK iOS, G3 bibliothèque utilisateur, C2b packs Meeshy rev 1, G1b versions des packs de tiers). Si `git log origin/dev..origin/claude/sticker-ref-23141` n'est pas vide ET qu'aucune PR ouverte ou fusionnée ne la porte déjà (`gh pr list --head claude/sticker-ref-23141 --state all`) : crée une branche `claude/stickers-vague2` depuis origin/claude/sticker-ref-23141, fusionne origin/dev dedans, rejoue les gardes NON iOS (shared, gateway, web si un type partagé a changé ; Android ne compile pas ici), corrige ce qui rougit à cause du chantier, ouvre la PR vers dev « Stickers par référence, vague 2 : bibliothèque utilisateur, packs Meeshy rev 1, versions des packs de tiers, cache du SDK » et fusionne-la. Si une PR de cette branche est ouverte, fais-la aboutir. NE réécris jamais claude/sticker-ref-23141 (aucun push dessus) : c'est la branche de la machine locale.

## 2. Les lots restants, dans cet ordre (prends le premier non fait dont les dépendances sont faites)

### G3b — Un sticker de bibliothèque ne se lit que par qui le voit cité : URL signée courte, export, purge, modération
Plateforme : gateway. Issues : #23143, #23150. Dépend de : G3.
Chemins : services/gateway/src/routes/stickers.ts, services/gateway/src/services/stickers/StickerLibrary.ts, services/gateway/src/services/stickers/UserStickerCitations.ts, services/gateway/src/routes/me/export-sections.ts, services/gateway/src/services/accountPurgeInventory.ts
Brief : Lot sensible : autorisation et données personnelles. La seconde relecture est `auditeur-adversarial`, et `conformite-juridique` relit l'export et la purge.

LIVRER :
- `GET /api/v1/stickers/:id`, servi :
  - au propriétaire ;
  - aux membres d'une conversation qui cite le sticker ;
  - à l'audience d'une publication qui le cite, sous la loi de la publication ;
  - sinon 404, sans fuite d'existence.
- URL signée COURTE, `Cache-Control: private`, jamais publique.
- `UserStickerCitations` n'AJOUTE que des lectures ; `record` ne change pas.
- Export RGPD de la bibliothèque.
- Purge du compte : fichiers et lignes. Chez les autres, les messages retombent sur `alt` + « Sticker indisponible ».
- Parité de modération avec une pièce jointe.

TÉMOINS :
- Non-membre : 404.
- Ex-membre : règle des pièces jointes.
- URL expirée refusée.
- L'export liste la bibliothèque ; la purge l'efface.
- Un sticker masqué n'est pas servi.

GARDES : suites touchées et voie de parité, `tsc`, schémas de réponse.

FIN : deux relectures adversariales soldées, commit (poussé) « Refs #23143 #23150 ».

### G4 — La passerelle reçoit et émet le message de type sticker : une référence admise champ par champ, aucune pièce jointe
Plateforme : gateway. Issues : #23142, #23146. Dépend de : S1, G1, G3.
Chemins : packages/shared/types/socketio-events/message.ts, packages/shared/types/api-schemas/message.ts, services/gateway/src/services/stickers/stickerRefAdmission.ts, services/gateway/src/services/stickers/messageSticker.ts, services/gateway/src/services/messaging/MessagingService.ts, services/gateway/src/services/messaging/attachmentKindAdmission.ts, services/gateway/src/services/messaging/nonTextBody.ts, services/gateway/src/services/messaging/clientDeclaredMetadata.ts, services/gateway/src/routes/conversations/messages-send.ts, services/gateway/src/socketio/handlers/MessageHandler.ts, services/gateway/src/socketio/messageNewPayload.ts, services/gateway/src/validation/socket-event-schemas.ts, services/gateway/src/routes/conversations/utils/last-message-media.ts
Brief : Lot sensible : admission et fail-closed en E2EE. La seconde relecture est `auditeur-adversarial`.

LIVRER :
- `MessageType` gagne `sticker`, dans shared et dans les schémas REST et socket.
- `stickerRefAdmission.ts` lit la référence (S1), puis applique la règle de son genre :
  - pack : version et clé existent ; `alt` RÉÉCRIT depuis le manifeste ; `lang` parmi les variantes ; `slots` inclus dans les zones et bornés ;
  - user : id existant, non supprimé, propriété de l'expéditeur ; citation enregistrée ;
  - emoji : clé valide ;
  - provider : `klipy` seul, bornes, aucune URL.
- Un message `sticker` porte UNE référence et AUCUNE pièce jointe.
- `content` est composé par `stickerMessageText` dans la langue de l'expéditeur.
- E2EE : une référence en clair est refusée (fail-closed) ; un message chiffré ne garde que le plafond de taille.
- L'ancien format (PNG + `metadata.sticker`) reste accepté tel quel jusqu'à la bascule.
- `message:new` émet la référence ADMISE, jamais la charge brute.
- `last-message-media` déduit le média « sticker » du type ; les vecteurs d'aperçu ne changent pas.
- `MessagingService.ts` compte 999 lignes : la logique vit dans `stickerRefAdmission.ts`, et l'on extrait d'abord si le fichier passe 1 000.

TÉMOINS, sur les TROIS chemins (REST, `message:send`, `message:send-with-attachments`) :
- Clés étrangères retirées.
- Version ou clé inexistante refusée.
- `alt` falsifié réécrit.
- Sticker d'un autre compte refusé.
- Pièce jointe refusée.
- Référence en clair en E2EE refusée.
- `content` = les textes des zones.
- Ancien format inchangé.

GARDES : suites touchées et voie de parité, `tsc`, `socket-payload-shape-gate`, `socket-event-orphan-gate`, schémas de réponse, budgets.

FIN : deux relectures adversariales soldées, commit (poussé) « Refs #23142 #23146 ».

### GL — La passerelle traduit une identité de sticker héritée en référence, depuis sa propre table
Plateforme : gateway. Issues : #23142. Dépend de : C2b, G1, G3.
Chemins : services/gateway/src/services/stickers/legacyStickerIdentity.ts, services/gateway/src/routes/stickers.ts
Brief : LIVRER `legacyStickerIdentity.ts` :
- Il lit la table de C2b (que C3 complète avec les gabarits) et traduit en `StickerRef`, à la version courante :
  - `mee.<id>`, `cat.<dossier>.<nom>`, `pack.<slug>.<clé>`, les gabarits et `emoji` ;
  - un `stickerId` de bibliothèque, vers son `publicId`, pour le PROPRIÉTAIRE seulement.
- `POST /api/v1/stickers/legacy-identities` (au plus 200 clés) rend `{ refs: (StickerRef|null)[] }`.
- La route sert la migration UNIQUE des favoris et des récents locaux des trois clients. La table ne quitte jamais la passerelle.
- G5a et G5b réutilisent ce module.

TÉMOINS :
- Chaque famille traduite.
- `stickerId` d'un autre compte ⇒ null.
- Identité inconnue ⇒ null, comptée.
- Plus de 200 clés : refusé.

GARDES : suites touchées et voie de parité, `tsc`, `route-manifest:generate`, catalogues d'adresses, schémas de réponse.

FIN : deux relectures adversariales soldées, commit (poussé) « Refs #23142 ». Le retrait à usage nul est un suivi.

### G4b — Le sticker par référence gagne les commentaires, les scènes, les notifications et le signalement
Plateforme : gateway. Issues : #23142. Dépend de : G4.
Chemins : services/gateway/src/services/PostCommentService.ts, services/gateway/src/routes/posts/commentCarriers.ts, services/gateway/src/routes/posts/types.ts, services/gateway/src/services/posts/storyEffectsV3.ts, packages/shared/types/canvas-v3.ts, packages/shared/fixtures/canvas-v3/, services/gateway/src/services/notifications/content-detail.ts, services/gateway/src/services/notifications/content-synthesis.ts, services/gateway/src/services/notifications/content-synthesis-strings.ts, services/gateway/src/routes/reports/target.ts
Brief : LIVRER :
- Commentaires : un commentaire porte une référence, admise par la MÊME porte que G4. Pour un sticker de bibliothèque, la citation est enregistrée et l'audience est celle de la publication.
- Scènes : l'objet sticker de `canvas-v3.ts` gagne une `ref` OPTIONNELLE, admise par `storyEffectsV3.ts`. Le mouvement reste sur l'objet, et les anciennes scènes gardent leur image.
- Notifications d'un message, d'une réponse ou d'une mention sticker :
  - la bannière dit « Sticker » + `alt`, sur les trois éventails ;
  - rien d'autre ne part à côté, ni URL d'actif ni autre champ (leçons 275, 279).
- Signalement : il saisit la référence et son texte.

TÉMOINS :
- Commentaire sticker sur les deux transports.
- Scène avec `ref` admise, clé étrangère retirée.
- Scène sans `ref` inchangée.
- Bannière « Sticker » + `alt` sur les trois éventails.
- Aucune URL d'actif dans la charge push.
- Le signalement porte la référence.

GARDES : suites touchées et voie de parité, `tsc`, vecteurs canvas-v3, schémas de réponse, budgets (`PostCommentService.ts` compte 860 lignes).

FIN : deux relectures adversariales soldées, commit (poussé) « Refs #23142 ».

### I-lib — iOS : Genmoji, Memoji et stickers du clavier deviennent des stickers de la bibliothèque, téléversés une fois, et un sticker Meeshy se copie
Plateforme : iOS (écrit, NON compilé ici). Issues : #23150. Dépend de : I1, G3.
Chemins : packages/MeeshySDK/Sources/MeeshySDK/Stickers/Library/, packages/MeeshySDK/Tests/MeeshySDKTests/Stickers/Library/, apps/ios/Meeshy/Features/Composer/StickerLibraryStore.swift, apps/ios/Meeshy/Features/Composer/StickerLibraryPaste.swift, apps/ios/Meeshy/Features/Main/Components/ComposerKeyboardStickers.swift, apps/ios/MeeshyTests/Unit/Stickers/Library/, apps/ios/Meeshy.xcodeproj/project.pbxproj
Brief : LIVRER :
- `sourceKey`, calculé AVANT toute conversion (`genmoji:<NSAdaptiveImageGlyph.contentIdentifier>` ou `sha256:<octets reçus>`), remplace l'identifiant local `kbd-`.
- resolve, puis UN téléversement, puis une `UserStickerRef`.
- Le HEIC d'un Genmoji reste sur l'appareil ; sa description ne part que comme `alt`.
- La bibliothèque locale migre UNE fois vers les ids serveur, sans double effet.
- « Copier » produit à la volée un PNG ou un GIF, jamais stocké.
- Sticker ou photo se décide par la forme ; dans le doute, « Garder comme sticker ».
- Les primitives vont dans `MeeshySDK/Stickers/Library/`, l'orchestration dans l'app.
- PR #23156 a livré le champ et la séparation du Genmoji ; l'envoi par référence revient à I-send.
- `conformite-juridique` relit les conditions d'Apple sur l'envoi d'un Genmoji converti.

TÉMOINS (XCTest, `MockStickerLibraryAPI`, aucune écriture sur un serveur réel) :
- Un Genmoji collé deux fois ⇒ un seul téléversement.
- Source connue ⇒ zéro octet.
- Migration rejouée sans double effet.
- Le HEIC n'est jamais téléversé.
- Copier produit un PNG.

GARDES :
- `pgrep -fl xcodebuild` ; un simulateur, pointé sur le staging.
- Tests ciblés de l'app et du SDK.
- `check_house_rules.sh`, `check_cohesion_budget.sh`, `check_test_registration.sh`, `check-accent-color-hardcoding.mjs`.
- `xcodegen generate`, pbxproj commité.
- `MessageAuthorRingTests`.

FIN : deux relectures adversariales soldées, commit (poussé) « Refs #23150 ».

### I2 — iOS lit un message sticker par sa référence : modèle, StickerRefView et cache pré-rempli
Plateforme : iOS (écrit, NON compilé ici). Issues : #23147. Dépend de : I1, G4, G3b, C2b.
Chemins : packages/MeeshySDK/Sources/MeeshySDK/Models/MessageSticker.swift, packages/MeeshySDK/Sources/MeeshySDK/Models/APIMessage.swift, packages/MeeshySDK/Sources/MeeshySDK/Models/MeeshyMessage.swift, packages/MeeshySDK/Sources/MeeshySDK/Persistence/MessageRecord.swift, packages/MeeshySDK/Sources/MeeshySDK/Persistence/MessageRecord+ToMessage.swift, packages/MeeshySDK/Sources/MeeshySDK/Sockets/ConversationUpdatedEvent.swift, packages/MeeshySDK/Sources/MeeshyUI/Stickers/, packages/MeeshySDK/Sources/MeeshyUI/Resources/StickerPrefill/, packages/MeeshySDK/Package.swift, packages/MeeshySDK/Tests/MeeshyUITests/Stickers/, .github/workflows/ios.yml
Brief : LIVRER :
- `MessageType.sticker`. La `StickerRef` d'un message `sticker` est portée par `APIMessage`, par l'événement socket et par `MessageRecord` (GRDB, migration additive).
- Le `MessageSticker` hérité reste en LECTURE SEULE.
- `StickerRefView` (MeeshyUI, vue feuille `Equatable`, aucun singleton observé) :
  - pack : Lottie par le moteur existant, ou WebP animé dès iOS 16 avec la première image en repli (choix arrêté par un témoin) ;
  - variante par `ReaderPrism` ;
  - zones par le miroir Swift, avec un témoin arabe ;
  - replis : `alt` + titre + « Sticker indisponible », libellés passés par l'app, aucune clé MeeshyUI avant tibrsn ;
  - user : URL signée ; emoji : glyphe ; provider : carte titrée.
- Cache pré-rempli dans `MeeshyUI/Resources/StickerPrefill/`, avec `--check` dans `ios.yml`.
- Jamais de spinner sur un cache non vide.

TÉMOINS :
- Décodage REST, socket et aller-retour GRDB.
- Clé étrangère ignorée.
- Variante de rang 2.
- Zone arabe.
- Repli.
- Ancien message inchangé.

GARDES :
- `pgrep -fl xcodebuild` ; un simulateur, pointé sur le staging.
- Tests ciblés.
- `check_house_rules.sh`, `check_cohesion_budget.sh`, `check_test_registration.sh`, `check-accent-color-hardcoding.mjs`, `MessageAuthorRingTests`.

FIN : deux relectures adversariales soldées, commit (poussé) « Refs #23147 ».

### I3 — iOS affiche le fil, les commentaires, les duos et les scènes par référence
Plateforme : iOS (écrit, NON compilé ici). Issues : #23147. Dépend de : I2, G4b.
Chemins : apps/ios/Meeshy/Features/Main/Views/Bubble/BubbleSticker.swift, apps/ios/Meeshy/Features/Main/Views/Bubble/MessageStickerArtwork.swift, apps/ios/Meeshy/Features/Main/Views/Bubble/CatalogueStickerArtwork.swift, apps/ios/Meeshy/Features/Main/Views/Bubble/BubbleContent.swift, apps/ios/Meeshy/Features/Main/Views/Bubble/BubbleContentBuilder.swift, apps/ios/Meeshy/Features/Main/Views/ConversationStickerRendering.swift, apps/ios/Meeshy/Features/Main/Views/ConversationPreviewLine.swift, apps/ios/Meeshy/Features/Main/Views/CommentRowView.swift, apps/ios/Meeshy/Features/Main/Views/FeedPostCard+CommentsPreview.swift, apps/ios/Meeshy/Features/Stories/Views/StoryCommentRowView.swift, apps/ios/Meeshy/Features/Main/Components/ReceivedSticker.swift, apps/ios/Meeshy/Features/Main/Services/StickerAltText.swift, packages/MeeshySDK/Sources/MeeshySDK/MessageCard/MessageCardSticker.swift, packages/MeeshySDK/Sources/MeeshySDK/Models/StickerPairing.swift, packages/MeeshySDK/Sources/MeeshySDK/Models/StickerFusion.swift, packages/MeeshySDK/Sources/MeeshySDK/Stickers/StickerFilmStore.swift, packages/MeeshySDK/Sources/MeeshySDK/Stickers/StickerCatalogueStore.swift, packages/MeeshySDK/Sources/MeeshySDK/Stickers/StickerPackFilmStore.swift, packages/MeeshySDK/Sources/MeeshySDK/Models/Story/StorySticker.swift, packages/MeeshySDK/Sources/MeeshyUI/Story/Canvas/Layers/StoryStickerLayer.swift, apps/ios/Meeshy.xcodeproj/project.pbxproj
Brief : LIVRER :
- Les bulles rendent `StickerRefView` pour un message `sticker` ; l'hérité reste en lecture seule.
- Les commentaires aussi.
- L'aperçu de liste et la carte de message disent « Sticker » + `alt`.
- Appariement et fusion se nourrissent des combinaisons des manifestes, par les adaptateurs d'I1. Un item non `u` ne se combine pas.
- Les lectures d'origine WEB (`/stickers/…` du site) disparaissent au profit du magasin.
- `StorySticker` décode une `ref` optionnelle, et `StoryStickerLayer` la rend d'abord, sinon l'image attachée.

TÉMOINS :
- Bulles : pack, bibliothèque, emoji.
- Duo combiné.
- Scène avec et sans `ref`.
- Aucune requête vers `/stickers/` du site.
- Ancien message inchangé.

GARDES : les gardes iOS complètes (house rules, cohésion, enregistrement, accent, xcodegen, `MessageAuthorRingTests`), sur un simulateur pointé sur le staging.

FIN : deux relectures adversariales soldées, commit (poussé) « Refs #23147 ».

### C3 — Les 200 gabarits deviennent le pack meeshy-gabarits rev 1 : 31 à zones, 169 en variantes par langue
Plateforme : iOS (écrit, NON compilé ici). Issues : #23144. Dépend de : C2b, I2.
Chemins : packages/MeeshySDK/Tests/MeeshyUITests/StickerTemplateExport/, apps/web/scripts/sticker-gabarits/, packages/shared/design/sticker-packs/, services/gateway/assets/packs/*.lottie, services/gateway/assets/packs/*.json, services/gateway/src/services/stickers/legacy-sticker-identities.json
Brief : Outil iOS (xcodebuild) : c'est le seul lot iOS de sa vague.

LIVRER :
- Un XCTest qui rend chacun des 200 gabarits CoreGraphics en PDF VECTORIEL ; ceux à légende, une fois par langue.
- `sticker-gabarits/` enchaîne `pdftocairo -svg` et l'exportateur `sticker-lottie`, pour sortir des `.lottie` 512 d'au plus 96 Ko.
- Les 31 gabarits à slots deviennent des items à ZONES : boîte, lignes et tailles viennent de la définition, mises en page par `layoutStickerText`.
- Les 169 à légende deviennent 7 variantes par langue.
- Le pack `meeshy-gabarits` rev 1 entre au registre, cliquet vert.
- La table des identités héritées reçoit les gabarits.
- Les données vont dans un commit séparé.

TÉMOINS :
- Le raster du `.lottie` comparé au raster CoreGraphics : écart de pixels borné, sur un échantillon par famille, arabe compris.
- Les zones égalent les cadres de texte.
- Le compte de 200 tient.
- Chaque actif passe le juge.

GARDES :
- `pgrep -fl xcodebuild` ; un simulateur.
- MeeshyUITests ciblés.
- `check_test_registration.sh`.
- shared build, tests du registre et du cliquet.

FIN : deux relectures adversariales soldées, commits locaux « Refs #23144 ». PORTÉE : la preuve de rendu web/Android est hors champ (milestone 340).

### I-shelf — La feuille de stickers iOS se nourrit des packs installés : étagères, recherche, moment, favoris et récents
Plateforme : iOS (écrit, NON compilé ici). Issues : #23147. Dépend de : I3, C3, GL.
Chemins : packages/MeeshySDK/Sources/MeeshyUI/Story/StickerShelfItem.swift, packages/MeeshySDK/Sources/MeeshyUI/Story/StickerSheetShelves.swift, packages/MeeshySDK/Sources/MeeshyUI/Story/MeeStickerCatalog.swift, packages/MeeshySDK/Sources/MeeshyUI/Story/MeeStickerCatalog+Index.swift, packages/MeeshySDK/Sources/MeeshyUI/Story/StickerUsageStore.swift, packages/MeeshySDK/Sources/MeeshyUI/Story/StickerFavoriteMenu.swift, packages/MeeshySDK/Sources/MeeshySDK/Stickers/StickerSearchIndex.swift, apps/ios/Meeshy/Features/Main/Components/StickerCatalogueSource.swift, apps/ios/Meeshy/Features/Main/Components/StickerCataloguePick.swift, apps/ios/Meeshy/Features/Main/Components/MessageStickerFavorite.swift
Brief : CONDITION : `claude/project-thread-tibrsn` est fusionnée dans dev. Elle touche `StickerSheetShelves`, `StickerPickerView*`, `MeeshyStickerSheet` et le catalogue MeeshyUI ; sinon, attendre.

LIVRER :
- Les étagères se nourrissent des packs INSTALLÉS (magasin I1). `StickerShelfItem` porte la `StickerRef` et l'item du manifeste.
- `MeeStickerCatalog` lit `mee`, `meo` et `mee-et-meo`.
- Recherche et moment passent par les adaptateurs Swift.
- Les gabarits viennent de `meeshy-gabarits`.
- Favoris et récents s'indexent par `stickerRefIdentity`. Leurs clés héritées se traduisent UNE fois par la route de GL, sans table côté client.

TÉMOINS :
- Les étagères sont les packs installés.
- Un favori hérité est retrouvé.
- Recherche par mot-clé.
- Un pack retiré quitte l'étagère.

GARDES : les gardes iOS complètes.

Si le lot dépasse ~1 500 lignes, scinder les sources et les favoris.

FIN : deux relectures adversariales soldées, commit (poussé) « Refs #23147 ».

### G5a — La passerelle normalise un sticker envoyé à l'ancien format, et l'admission PNG des stickers se retire
Plateforme : gateway. Issues : #23142. Dépend de : G4, G4b, G1b, GL, C3.
Chemins : services/gateway/src/services/stickers/legacyStickerNormalization.ts, services/gateway/src/services/stickers/messageSticker.ts, services/gateway/src/services/messaging/attachmentKindAdmission.ts, packages/shared/utils/catalog-sticker-proof.ts, packages/shared/__tests__/catalog-sticker-proof.test.ts
Brief : Lot sensible : il réécrit à l'écriture des données stockées. La seconde relecture est `auditeur-adversarial`.

LIVRER :
- Le mode serveur `STICKER_LEGACY_WRITES` : `accept` par défaut, `normalize` à la bascule. Il est documenté pour le runbook de G5b.
- En `normalize`, une écriture à l'ancien format devient un message `sticker` à référence, traduite par GL :
  - la pièce jointe est détachée, non supprimée ;
  - `animation` est abandonnée et comptée.
- Identité inconnue ⇒ refus explicite (fail-closed), compté.
- Des métriques pour chaque branche.
- `proveCatalogSticker` (#23026) et l'admission PNG d'un sticker se retirent quand chaque famille est couverte.

TÉMOINS :
- Chaque famille normalisée, sur les trois chemins.
- Identité inconnue refusée.
- Mode `accept` inchangé.
- Compteurs incrémentés.

GARDES : suites touchées et voie de parité, `tsc`, shared build et vitest.

FIN : deux relectures adversariales soldées, commit (poussé) « Refs #23142 ».

### I-picker — Les vues de la feuille iOS rendent et choisissent des références, et la pose sur une scène écrit la ref
Plateforme : iOS (écrit, NON compilé ici). Issues : #23147. Dépend de : I-shelf.
Chemins : packages/MeeshySDK/Sources/MeeshyUI/Story/StickerPickerView.swift, packages/MeeshySDK/Sources/MeeshyUI/Story/StickerPickerView+Emoji.swift, packages/MeeshySDK/Sources/MeeshyUI/Story/StickerPickerView+Flat.swift, packages/MeeshySDK/Sources/MeeshyUI/Story/StickerPickerView+FlatCells.swift, packages/MeeshySDK/Sources/MeeshyUI/Story/StickerPickerView+Mee.swift, packages/MeeshySDK/Sources/MeeshyUI/Story/StickerPickerView+MeeInstants.swift, packages/MeeshySDK/Sources/MeeshyUI/Story/StickerPickerView+Templates.swift, packages/MeeshySDK/Sources/MeeshyUI/Story/StickerPickerView+Vertical.swift, packages/MeeshySDK/Sources/MeeshyUI/Story/StickerSheetGrid.swift, packages/MeeshySDK/Sources/MeeshyUI/Story/StickerFlatShelf.swift, packages/MeeshySDK/Sources/MeeshyUI/Story/StickerFlatControls.swift, packages/MeeshySDK/Sources/MeeshyUI/Story/StickerPackCellArtwork.swift, packages/MeeshySDK/Sources/MeeshyUI/Story/StickerPackFilmView.swift, packages/MeeshySDK/Sources/MeeshyUI/Story/StickerPackShopView.swift, packages/MeeshySDK/Sources/MeeshyUI/Story/StickerPackShowcase.swift, packages/MeeshySDK/Sources/MeeshyUI/Story/MeeStickerFilmView.swift, packages/MeeshySDK/Sources/MeeshyUI/Story/StickerInstantFieldsBand.swift, packages/MeeshySDK/Sources/MeeshyUI/Story/StickerInstantPrefill.swift, packages/MeeshySDK/Sources/MeeshyUI/Story/StoryComposerViewModel+StickersAndPlaces.swift, apps/ios/Meeshy/Features/Main/Components/MeeshyStickerSheet.swift, apps/ios/Meeshy/Features/Main/Views/ConversationView+StickerSheet.swift, apps/ios/Meeshy/Features/Main/Views/ConversationStickerCatalogue.swift, apps/ios/Meeshy/Features/Main/Views/StickerSheetView.swift, apps/ios/Meeshy.xcodeproj/project.pbxproj
Brief : CONDITION : `claude/project-thread-tibrsn` est fusionnée dans dev ; sinon, attendre.

LIVRER :
- Les cellules se rendent par `StickerRefView`.
- La sélection rend une `StickerRef` ; un Instant rempli donne des `slots` bornés.
- La pose sur une scène (`StoryComposerViewModel+StickersAndPlaces`) écrit la `ref` dans `StorySticker`. Le mouvement reste sur l'objet.
- L'onglet des gabarits devient l'étagère `meeshy-gabarits`.
- La boutique installe et retire.

TÉMOINS :
- Sélection ⇒ la référence exacte.
- Instant ⇒ `slots`.
- Pose sur scène ⇒ `ref` encodée.
- Installer et retirer.

GARDES : les gardes iOS complètes, pbxproj régénéré.

FIN : deux relectures adversariales soldées, commit (poussé) « Refs #23147 ».

### I-send — iOS envoie un sticker par sa seule référence : zéro octet téléversé, Genmoji compris
Plateforme : iOS (écrit, NON compilé ici). Issues : #23147, #23150. Dépend de : I-picker, I-lib, G4, G4b.
Chemins : apps/ios/Meeshy/Features/Main/Services/StickerSendPipeline.swift, apps/ios/Meeshy/Features/Main/Views/ConversationView+Sticker.swift, apps/ios/Meeshy/Features/Main/Views/StickerOptimisticAttachment.swift, apps/ios/Meeshy/Features/Main/ViewModels/ConversationViewModel+Send.swift, apps/ios/Meeshy/Features/Main/ViewModels/ConversationViewModel+OptimisticRecords.swift, apps/ios/Meeshy/Features/Main/ViewModels/Conversation/OptimisticMessageStager.swift, apps/ios/Meeshy/Features/Main/Services/MessageForwardService.swift, apps/ios/Meeshy/Features/Main/Views/PostDetailView+CommentComposer.swift, apps/ios/Meeshy/Features/Main/Views/CommentAttachmentIntake.swift, packages/MeeshySDK/Sources/MeeshySDK/Models/SendMessageRequest.swift, packages/MeeshySDK/Sources/MeeshySDK/Models/Send/OutgoingMessage.swift, packages/MeeshySDK/Sources/MeeshySDK/Sockets/MessageSocketManager+Send.swift, packages/MeeshySDK/Sources/MeeshySDK/Sockets/MessageSocketProviding.swift, packages/MeeshySDK/Sources/MeeshySDK/Persistence/OfflineQueueItem.swift, packages/MeeshySDK/Sources/MeeshySDK/Persistence/OfflineQueueProtocols.swift, packages/MeeshySDK/Sources/MeeshySDK/Persistence/OfflineMessageQueueing+StickerShim.swift, apps/ios/Meeshy.xcodeproj/project.pbxproj
Brief : LIVRER :
- Un sticker part comme un message `sticker` : UNE référence, ZÉRO pièce jointe.
- La bulle optimiste s'affiche aussitôt ; un échec la retire.
- File hors ligne.
- Transférer un sticker transfère la référence.
- Le commentaire sticker aussi.
- Un Genmoji séparé de la phrase (#23156) part comme `UserStickerRef`.
- En conversation chiffrée, le chemin d'aujourd'hui reste jusqu'à E2.
- Les libellés vont dans le catalogue de l'app.

TÉMOINS :
- Zéro téléversement.
- La charge est la référence seule.
- Genmoji ⇒ un message à part, de genre `user`.
- Hors ligne ⇒ rejoué une fois.
- Transfert.
- Échec ⇒ retour arrière.

GARDES : les gardes iOS complètes.

FIN : deux relectures adversariales soldées, commit (poussé) « Refs #23147 #23150 ».

### I-klipy — Un GIF ou un sticker KLIPY part d'iOS par référence, résolu par le destinataire, jamais réhébergé
Plateforme : iOS (écrit, NON compilé ici). Issues : #23146, #23147. Dépend de : I-send.
Chemins : packages/MeeshySDK/Sources/MeeshySDK/Integrations/KlipyClient.swift, packages/MeeshySDK/Sources/MeeshySDK/Integrations/KlipyRefResolver.swift, packages/MeeshySDK/Sources/MeeshyUI/Stickers/ProviderMediaView.swift, apps/ios/Meeshy/Features/Main/Components/KlipyAvailability.swift, apps/ios/Meeshy/Features/Main/Views/ConversationView+Sticker.swift, apps/ios/Meeshy.xcodeproj/project.pbxproj
Brief : CONDITION : la branche de #23190 est fusionnée dans dev ; sinon, attendre. Ne toucher à AUCUN texte d'avertissement, ni aux CGU.

LIVRER :
- `KlipyClient` gagne `items(slugs:)` par lots, et `share(slug:)`.
- `KlipyRefResolver` regroupe les slugs visibles.
- `ProviderMediaView` charge depuis `static*.klipy.com`, avec le classement de contenu du lecteur. Si le média manque : carte titrée « GIF indisponible », à la bonne taille.
- Choisir un GIF ou un sticker KLIPY envoie une `ProviderMediaRef` par le pipeline d'I-send, puis signale l'envoi.
- `KlipyGifPayload.data(of:)` disparaît. Dans `KlipyAvailability.swift`, seule `KlipyGifPayload` est touchée.

TÉMOINS :
- Aucun octet KLIPY téléversé.
- Référence sans URL.
- Lots regroupés.
- Média absent ⇒ carte.

GARDES : les gardes iOS complètes.

FIN : deux relectures adversariales soldées, commit (poussé) « Refs #23146 #23147 ».

### E2 — Dans une conversation chiffrée, la référence d'un sticker voyage dans la charge chiffrée et le client la vérifie
Plateforme : multi. Issues : #23142. Dépend de : S1, G4, I-send, I-klipy.
Chemins : packages/shared/types/e2ee-content.ts, packages/shared/scripts/generate-e2ee-content-vectors.mjs, packages/shared/fixtures/e2ee-content/, packages/MeeshySDK/Sources/MeeshyE2EE/E2EEContent.swift, apps/ios/Meeshy/Features/Main/ViewModels/Conversation/EndToEndSendSealer.swift, apps/android/core/e2ee/src/main/kotlin/me/meeshy/core/e2ee/content/, apps/android/core/e2ee/src/test/kotlin/me/meeshy/core/e2ee/content/, apps/web/src/lib/e2ee/
Brief : Lot CRYPTO, et seul lot iOS de sa vague.
- D'abord, ouvrir son issue au milestone #336.
- `crypto-e2ee` relit la conception AVANT la première ligne.
- La seconde relecture est `auditeur-adversarial`.

LIVRER :
- Une clé OPTIONNELLE `sticker` dans e2eeContentV1, pour `pack`, `emoji` et `provider`. Un sticker `user` garde le chemin d'aujourd'hui jusqu'à #10789.
- L'enveloppe ne dit pas que c'est un sticker : le type extérieur ne change pas.
- Les vecteurs sont régénérés UNE fois et rejoués par le web, Swift et Kotlin.
- À l'envoi, le scelleur des trois plateformes scelle la référence.
- À la réception, le CLIENT vérifie la référence déchiffrée contre le manifeste (version et clé existent, `alt` du manifeste), sinon il applique le repli.
- Aucun texte copié en clair côté serveur.

TÉMOINS :
- Aller-retour identique sur les trois plateformes.
- Un ancien décodeur ignore la clé.
- Référence altérée ⇒ repli.
- La passerelle ne voit ni le type ni le texte.
- `user` en E2EE inchangé.

GARDES :
- shared : build et vitest.
- iOS : MeeshyE2EE, tests ciblés de l'app, gardes iOS.
- Android : `assembleDebug` et `testDebugUnitTest`.
- web : `bun test` COMPLET, `bun run build`, `durable-plaintext-sinks`.

FIN : deux relectures adversariales soldées, commits locaux « Refs #23142 » et la nouvelle issue. PORTÉE : passerelle et iOS seulement ; web et Android suivent (#23222, #23223, #23232, #23233).

### G5b — La bascule : une migration unique des stickers vers les références, et le runbook des planchers
Plateforme : gateway. Issues : #23142. Dépend de : G5a, G3, G1b, C3, I-send, I-klipy, I-lib, E2.
Chemins : services/gateway/scripts/migrate-stickers-to-refs.ts, services/gateway/scripts/republish-third-party-sticker-packs.ts, services/gateway/src/__tests__/unit/scripts/migrate-stickers-to-refs.test.ts, services/gateway/src/__tests__/unit/scripts/republish-third-party-sticker-packs.test.ts, services/gateway/decisions/
Brief : Lot de MIGRATION DE DONNÉES : la seconde relecture est `auditeur-adversarial`, et `sre-infra` relit le runbook.

LIVRER `migrate-stickers-to-refs.ts` :
- Il réécrit `Message.metadata.sticker` et `PostComment.metadata.sticker`, en conversations NON chiffrées seulement.
- Les identités viennent de GL. Version courante, `alt` existant, `stickerId` vers `publicId`, `messageType` vers `sticker`.
- Le PNG est détaché, non supprimé ; `animation` est abandonnée et comptée.
- Idempotent, joué à blanc d'abord, par lots ; il compte ce qu'il ne sait pas réécrire.

AUSSI :
- `republish-third-party-sticker-packs.ts` publie la rev 1 de chaque pack de tiers, par le portail G2.
- Une décision datée (exception à #9223) porte le RUNBOOK de bascule :
  1. Les builds iOS et Android sont approuvés et RETENUS (publication manuelle) avant la fusion finale.
  2. La promotion qui suit EST la bascule, dans la même heure : déploiement, planchers iOS et Android montés, `MIN_WEB_BUILD`, `STICKER_LEGACY_WRITES=normalize`, publication des builds.
  3. La migration de staging se joue en autonomie après la fusion finale.
  4. Celle de PRODUCTION n'a lieu qu'avec le feu vert du porteur et une sauvegarde vérifiée.
  5. Le retour arrière est prêt.

TÉMOINS :
- Chaque famille réécrite.
- Conversation chiffrée intacte.
- Second passage ⇒ zéro écriture.
- Inconnu compté.
- PNG présent.

GARDES : suites touchées et voie de parité, `tsc`.

FIN : deux relectures adversariales soldées, commit (poussé) « Refs #23142 ». Aucune exécution en production. PORTÉE : écris la migration et son runbook, prouvés par des témoins sur une base de test ; tu ne l'exécutes NULLE PART (le staging se joue en local, la production attend le porteur). La bascule ne coupe pas l'ancien chemin tant que web et Android (milestone 340) n'envoient pas par référence ; le pont G5a reste en place pour eux.

## 3. Comment livrer un lot PASSERELLE / PARTAGÉ (G*, C3 côté actifs, E2 et G5 côté serveur)
1. Branche `claude/stickers-passerelle-<lot en minuscules>` depuis origin/dev ; premier commit poussé dans les 15 minutes.
2. TDD. Préconditions : `bun install --ignore-scripts --no-save` ; `cd packages/shared && bun run build && npx prisma generate --generator client`. Gardes : shared vitest complet ; gateway `npx tsc --noEmit` + suites touchées + voie de parité (`node scripts/ci/voie-parite.mjs --liste gateway`) ; apps/web `bun test` complet + build SI un type partagé qu'il consomme change. Un rouge qui tombe aussi sur origin/dev nu n'est pas à toi : prouve-le et continue. Ne committe jamais bun.lock.
3. Relecture : deux sous-agents (outil Agent) relisent ton diff sans le modifier — `architecte-systeme` (contrat, sémantique, correction, il rejoue les tests) et `auditeur-adversarial` (sécurité, E2EE fail-closed, contrôle d'accès, fuite d'identité, champs voisins). Deux tours AU PLUS. Seul un défaut GRAVE bloque (faille, perte de données, contrat cassé, test rouge, crash, régression visible) ; le reste devient une issue (milestone #336, titre sémantique).
4. Fusionne origin/dev dans ta branche (jamais de rebase), rejoue les gardes, pousse, ouvre la PR vers dev (corps : lot, issues, preuves chiffrées, SHA de dev contenu, « Refs #n ») et fusionne-la (`gh pr merge --merge`). Si la fusion t'est impossible, laisse la PR prête, note-le dans le journal et continue sur les lots qui n'en dépendent pas.

## 4. Comment livrer un lot iOS (I-*, et la part iOS de C3 / E2)
Tu ne peux NI compiler NI tester iOS ici : c'est la machine locale du porteur qui compilera, testera et corrigera quand elle sera disponible. Donc :
1. Une seule branche cumulative `claude/stickers-ios-cloud` (crée-la depuis origin/dev si absente) ; au début de chaque lot iOS, fusionne origin/dev dedans (jamais de rebase).
2. Écris le Swift avec un soin maximal, sur les modèles du code voisin (lis-les) : APPROCHE KIT — briques réutilisables et agnostiques dans packages/MeeshySDK (MeeshySDK : modèles, cache par empreinte, résolveur de variante ; MeeshyUI : composants du kit, verre, MeeshyMotion, tokens), orchestration produit dans apps/ios ; UNE seule vue de rendu d'un sticker par référence, réutilisée partout ; protocole `{Service}Providing` avant chaque service, injection par init avec `.shared` par défaut ; cache-first, VoiceOver (alt), Dynamic Type, clair/sombre, iOS 16→26. Écris les tests XCTest / Swift Testing du comportement (ils seront joués en local). Vérifie ce que tu peux sans Xcode : `bash apps/ios/scripts/check_house_rules.sh`, `check_cohesion_budget.sh`, `check_test_registration.sh` si ces scripts tournent sous Linux, et relis chaque API Apple que tu appelles (disponibilité iOS 16).
3. Ne touche PAS au project.pbxproj : la machine locale lancera xcodegen. Mets `[xcodegen]` dans le message de commit d'un lot qui ajoute ou retire un fichier.
4. Relecture : `architecte-systeme` + `auditeur-adversarial`, deux tours au plus, comme ci-dessus ; ajoute à la relecture : « ce Swift compile-t-il ? noms, signatures, isolation acteur/Sendable, disponibilité iOS 16 ».
5. Commits sur claude/stickers-ios-cloud, push. Tiens UNE PR brouillon `claude/stickers-ios-cloud` → dev, intitulée « Stickers par référence, iOS : lots écrits dans le cloud, à compiler et tester en local », dont le corps liste les lots iOS écrits et ce qu'ils attendent de la vérification locale. Ne la fusionne JAMAIS toi-même (dev doit rester vert ; c'est la machine locale qui la prouve et la fusionne).
6. Un lot iOS suivant peut s'empiler sur le précédent dans cette même branche.

## 5. Fin d'exécution
Arrête-toi proprement après au plus 3 lots, ou avant si tu sens la fin de ta fenêtre : tout est commité et poussé, le journal de #23141 est à jour, le verrou est libéré. Quand TOUS les lots sont faits (passerelle dans dev, iOS dans la PR brouillon), écris « CHANTIER CLOUD TERMINÉ » en tête du journal et n'écris plus rien aux exécutions suivantes.
Ton dernier message : lots faits cette fois (PR, commit, chiffres), issues ouvertes, prochain lot, blocages.
