# Shared Fixtures

Domicile des vecteurs de test partagés (contrat Lentille/Focal, workshop `tasks/lentille-focal-workshop.md` §2.3).
Écrits par L0 (noyau TypeScript, LWS-0/1/2) — `packages/shared/`.
Lus par les 3 plateformes : shared/web (Jest, import direct), iOS (XCTest, ressource de bundle copiée par XcodeGen), Android (JUnit, ressource symlinkée par Gradle).

## `reading-modes/personal-mission.vectors.json` (#9539, #21268)

- Le tirage de la mission personnelle « Pour toi » (`utils/game/personal-mission.ts`, `drawPersonalMission`) : `{ _label, input, expected }`, `input` étant l'entrée ENTIÈRE du tirage (compte, jour, niveau, Flamme, minute locale, histogramme des heures, usages, langues, signaux exclus, profil) et `expected` `{ mission, startMinute, endMinute }` ou `null`. Plage de 180 min, début à une heure pleine de 6–9 h, 11–14 h ou 17–20 h ; mission choisie APRÈS la plage, parmi les gabarits que l'habitude du compte tient dans ces trois heures. **Générés** en exécutant la loi TS (`UPDATE_PERSONAL_MISSION_VECTORS=1`), gardés par `__tests__/vectors/personal-mission.vectors.test.ts`. À rejouer par `GamePersonalMission.swift` (MeeshySDK) et `GamePersonalMission.kt` (`:core:model`), par chemin relatif.

## `reading-modes/message-grouping.vectors.json` (#25144)

- La rupture du regroupement des messages (`utils/message-grouping.ts`, `groupBoundaries`) : `{ _label, input: { dayOffsetMinutes?, turns: [{ senderId, isSystem?, atMs }] }, expected: { heads, tails } }`. Les messages d'un fil, du plus ancien au plus récent, et pour chacun : ouvre-t-il une suite, la ferme-t-il ? Même auteur identifié, même jour du lecteur (`dayOffsetMinutes`, en minutes — entier ou non : +330 pour l'Inde, chaque rejeu le pose en fuseau FIXE), aucun avis système, et MOINS de 180 000 ms depuis le message PRÉCÉDENT (borne exclue, écart négatif toléré à toute amplitude, fenêtre mesurée de voisin à voisin). **Écrits à la main** — un oracle indépendant de la loi TS, jamais généré en l'exécutant ; le fil vide (`turns: []`) n'a pas de vecteur (les rejeux natifs exigent un fil non vide) et se garde par un test direct de `__tests__/vectors/message-grouping.vectors.test.ts`. Rejoués par `__tests__/vectors/message-grouping.vectors.test.ts`, la Rivière (`river-lanes.vectors.json`, mêmes bornes), le web (`apps/web/src/lib/grouping.test.ts`), iOS (`MessageGroupingVectorTests`) et Android (`MessageGroupingVectorsTest`, `:core:model`), par chemin relatif.

## `reading-modes/media-grid.vectors.json` (#25144)

- La grille de médias d'une bulle de 2 à 4 pièces (`utils/media-grid.ts`, `mediaGridLayout`) : `{ _label, input: { width, spacing?, ratios: [largeur/hauteur | null] }, expected: null | { height, cells: [{ x, y, width, height }] } }`. Chaque pièce garde le RAPPORT de son média (borné à [0,6 ; 1,8], 4/3 s'il est inconnu) : deux pièces en rangée justifiée, trois en héros + deux cases empilées, quatre en deux rangées justifiées ; au-delà de quatre, les quatre premières. Une seule pièce, aucune, une largeur nulle ou négative : `null` (le solo a ses lois) ; précondition de l'appelant : `0 ≤ interstice < largeur`. **Écrits par un oracle Python indépendant** de la loi TS, versionné à côté d'eux (`media-grid-oracle.py` : `python3 media-grid-oracle.py check` rejoue chaque vecteur, `write` réécrit chaque attendu depuis son entrée — les rapports TELS QU'ÉCRITS, à six décimales, jamais pris sur la loi), jamais générés en exécutant la loi TS. Les valeurs que JSON ne porte pas (NaN, ±Infinity, `undefined`) se gardent par des tests directs de `__tests__/vectors/media-grid.vectors.test.ts`. Rejoués par ce test, le web (`apps/web/src/lib/view/media-grid-layout.test.ts`), iOS (`MediaGridLayoutVectorTests`) et Android (`MediaGridVectorsTest`, `:core:model`), par chemin relatif, tolérance 1e-3.

## `reading-modes/row-rhythm.vectors.json` (#25144)

- Le rythme vertical de la rangée plate (`utils/row-rhythm.ts`, `rowRhythm`) : `{ _label, input: { density: 'script' | 'focal' }, expected: { paddingVertical, groupTopPadding, flagLineTuck } }`. **Script = lecture dense** (2 / 4 / 2, le fil resserré), **Focal = lecture aérée** (3 / 8 / 3). **Écrits à la main.** Rejoués par `__tests__/vectors/row-rhythm.vectors.test.ts`, le web (`reading-mode/metrics.test.ts`), iOS (`FocalRowRhythmVectorTests`) et Android (`FocalRowRhythmVectorsTest`, `:core:model`), par chemin relatif.

## `reading-modes/voice-languages.vectors.json`, `voice-flags-offer.vectors.json` et `transcript-fold.vectors.json` (#26780)

- La transcription d'un vocal (`utils/voice-transcript.ts`) : `voiceLanguages` rend les langues de sa rangée de drapeaux (la langue parlée d'abord, puis chaque piste traduite dans l'ordre de leur langue, une seule fois par langue, rien sous deux langues), `voiceFlagsOffer` dit si un de ces drapeaux fait déjà ce que ferait la marque de traduction du message (elle s'efface alors), `foldTranscript` dit si elle est LONGUE (plus de 255 unités UTF-16) et ce qui s'en lit repliée, coupé au mot, sans jamais déplacer l'index d'un segment : le karaoké s'y repère plié comme déplié. **Écrits à la main.** Rejoués par `__tests__/vectors/voice-transcript.vectors.test.ts`, iOS (`VoiceTranscriptLawVectorTests`, MeeshyUITests) et Android (`VoiceTranscriptLawVectorsTest`, `:core:model`), par chemin relatif ; le web consomme la loi.

## `suggested-replies/` (#22901–#22906)

- Les quatre lois des réponses suggérées rédigées sur l'appareil (`utils/suggested-replies/`) : `situation.vectors.json` (le classifieur du plancher, `classifySuggestedReplySituation` : `{ _label, input: { text, kind?, language? }, expected: situation | null }`), `plan.vectors.json` (la loi du déclenchement, `planSuggestedReplies` : le silence et sa raison, ou l'ancre, la langue de réponse, la situation et le nombre de phrases du plancher), `context.vectors.json` (la loi du contexte, `buildSuggestedReplyContext` : ce qu'un modèle reçoit, les éléments protégés qui le bornent et la plus proche échéance), `output.vectors.json` (la loi de sortie, `acceptSuggestedReplies`, seuil d'écho compris) et `prompt.vectors.json` (`suggestedRepliesInstructions` et `suggestedRepliesPrompt` : un gabarit se remplit en UNE passe littérale, si bien qu'un `$'` ou un `{LANGUAGE}` écrit dans un message reste du texte). **Écrits à la main** — un oracle indépendant de la loi TS. Rejoués par `utils/__tests__/suggested-replies.test.ts`, par MeeshySDK (`Tests/MeeshySDKTests/SuggestedReplies/`) et par `:core:model` (`me.meeshy.sdk.model.suggestedreplies`), par chemin relatif. Le catalogue des phrases et des lexiques n'est pas un vecteur : ses miroirs Swift et Kotlin sont GÉNÉRÉS (`bun run suggested-replies:generate`).

## `content-link/` (#19331)

- `content-link.vectors.json` — la loi `contentLinkTarget` (`utils/content-link.ts`) : `{ _label, input, expected }`, `expected` étant `{ kind: 'content', postId, type }` (`type` : `POST`, `REEL`, `STORY`, `STATUS` ou `null` pour une forme ancienne), `{ kind: 'tracked', token }` ou `null`. Rejoués par le test TS, par le miroir Swift (`ContentLinkTarget`, MeeshySDK) et par le miroir Kotlin (`:core:model`) : un hôte, un chemin ou une forme d'identifiant ajouté à l'un se voit chez les deux autres.

## `scene-sticker/` (#26804, #26805, #26806)

- `scene-sticker.vectors.json` — les stickers de lien, de mention et de publication posés sur une scène (`utils/scene-sticker-style.ts`, `utils/scene-content-card.ts`) : `linkStyles` et `nextLinkStyle` (le tour des formes d'un lien au double toucher), `typedLinks` (`sceneLinkFromText` : le texte ENTIER est-il un lien ?), `content` et `contentSlots` (quelle publication une carte montre, et les trois seules chaînes qui voyagent), `mentionVariants` et `mentionCycle` (les apparences d'une mention), `contentCard` (la taille de la carte, en points de la scène de 1080). **Écrits à la main.** Rejoués par `__tests__/scene-sticker.test.ts`, iOS (`SceneStickerVectorTests`) et Android (`SceneStickerVectorParityTest`, `:core:model`), par chemin relatif.

## `content-card-visual/` (#20211, #20233, #20234)

- `content-card-visual.vectors.json` — ce que le bloc visuel de la carte d'un contenu partagé montre : `{ _label, post, expected }`, `post` étant le post SERVI (`GET /posts/:id`) et `expected` `{ kind: 'none' }`, `{ kind: 'media', mediaId, mediaKind }` (image, ou image de garde d'une vidéo), `{ kind: 'slideshow', pages: [{ mediaId, mediaKind } | { scene }] }`, `{ kind: 'sound', attachmentId, url, durationSeconds }` ou `{ kind: 'scene', index, carrierId }`. **Écrits à la main** d'après la règle iOS (`ContentCardVisual.swift`). Rejoués par iOS (`ContentCardVisualVectorTests`), Android (`ContentCardVisualVectorParityTest`, `:core:model`) et le web (`apps/web/src/lib/feed/content-card-visual.test.ts`), par chemin relatif.

## `long-message/` (#8147)

- `excerpt.vectors.json` — la loi `longMessageExcerpt` (`utils/long-message.ts`) : `{ _label, input: { text }, expected: { truncated, excerpt } }`, générés en exécutant la loi TS. iOS les rejoue contre son miroir Swift.
- `focal-metrics.json` — le bloc de verre du Focal (`utils/focal-metrics.ts`, `FOCAL_METRICS`) : mêmes clés, mêmes valeurs ; iOS recopie ses constantes et les compare à ce fichier.

## `e2ee-attachment/` (#10789)

- `client-v1.vectors.json` — le format `client-v1` d'une pièce jointe chiffrée de bout en bout (celui de Signal : `IV ‖ AES-256-CBC-PKCS7 ‖ HMAC-SHA256`, remplissage de Signal, condensat SHA-256) : `{ name, key, iv, plaintext, size, paddedSize, blob, digest }`, écrits par OpenSSL (`generate-with-openssl.py`, `python3 generate-with-openssl.py > client-v1.vectors.json`) — une implémentation indépendante des deux qui les rejouent : TypeScript (`utils/e2ee-attachment-cipher.ts`, WebCrypto) et Swift (`E2EEAttachmentCipher`, CommonCrypto + CryptoKit). Le premier vecteur reprend la clé et l'IV de NIST SP 800-38A F.2.5 : ses 64 premiers octets chiffrés sont ceux de la norme. Sur divergence, c'est le VECTEUR qui a raison.

## `device-tier-vectors.json` (#11281)

- Le tier média d'un appareil (bas / moyen / haut / pro) sur des entrées NEUTRES `{ memoryGB, cores, maxFps, hwAV1, hwHEVC, lowPower, thermal }` → `tier`. Aucune puce : la détection de puce, côté iOS, ne fait que PRODUIRE ces entrées. iOS le rejoue (`DeviceMediaTierVectorTests`, loi `DeviceMediaTier.classify`) ; Android le rejoue aussi (`DeviceMediaTierVectorsTest` dans `:core:model`, même loi `DeviceMediaTier.classify`, sur JVM nue) ; la jumelle web W10 (`apps/web/src/lib/device/capability-tier.ts`) le rejouera telle quelle.

## `relation-access-cases.json` (#13927)

- La loi d'accès des cercles `resolveRelationAccess` (`utils/relation-access.ts`) : `{ id, matrix, input, expected }`, **écrits à la main** — un oracle indépendant de la loi TS, jamais généré en l'exécutant. Rejoués par `__tests__/relation-access.test.ts`, puis par les miroirs Swift (`RelationAccess.swift`) et Kotlin (`RelationAccess.kt`) dans leurs sous-lots.

## `relation-export-badge.vectors.json` (#13997)

- Le logo de cercle de l'intro d'une story exportée (`utils/relation-export-badge.ts`, `relationExportBadge`) : niveau EFFECTIF servi (brut) → emoji ou `null`. Seuil `minLevel` = Proche. iOS (`MeeshySDK`, `RelationExportBadge.swift`) et Android (`:core:model`) rejouent le fichier par chemin relatif, comme `device-tier-vectors.json`.

## `mentionable-scope.vectors.json` (#14066, #14071)

- Qui peut-on mentionner dans une conversation : `scopes` (type BRUT servi → `interlocutor` / `members` / `directory` / `null`, correspondance exacte comme la passerelle) et `admits` (type + appartenance + membres connus → une mention de `candidateId` a-t-elle un effet ?), **écrits à la main**. Loi : `utils/mention-lookup.ts` (`mentionableScope`, `mentionReachOf`, `isMentionableIn`). Rejoués par `utils/__tests__/mention-lookup.test.ts`, iOS (`MentionSuggestionRuleTests`, `MentionReach`) et Android (`MentionableScopeVectorsTest`, `:core:model`), par chemin relatif.

## `keyframe-scale.vectors.json` (#14316)

- L'échelle d'une image clé MULTIPLIE celle de l'objet : `{ _label, objectScale, startTime, at, keyframes, renderedScale }`, **écrits à la main**, rendu = `objectScale × facteur` interpolé au temps local, un canal sans image clé (ou avant sa première) comptant pour 1. Rejoués par iOS (`StoryKeyframeScaleVectorTests` : `StoryRenderer`, description Core Animation, signature de `StoryRendererCache`), Android (`KeyframeScaleVectorsTest` dans `:core:model`, `StoryKeyframeScaleVectorsTest` dans `:feature:stories`) et le web (`apps/web/src/lib/canvas/pose-keyframe-scale.test.ts`, `objectPose`), par chemin relatif. Règle écrite dans `docs/product/meeshy-reader-modele.md`.

## `libsignal/cross-platform.vectors.json` (#17113)

- Les vecteurs CROISÉS de libsignal : identités, pré-clé signée, pré-clé Kyber et pré-clé unique de Bob (enregistrements sérialisés par libsignal), deux `PreKeySignalMessage` d'Alice (PQXDH), puis deux sessions SÉRIALISÉES qui, rechargées, ouvrent chacune le `SignalMessage` suivant (rétrocompatibilité #9231), avec leurs clairs attendus. **Générés** par la vraie bibliothèque (`node scripts/generate-libsignal-vectors.mjs`, qui vérifie chaque vecteur avant d'écrire) — clés de TEST seulement. Rejoués par la passerelle (`services/gateway/src/services/e2ee/__tests__/libsignal-cross-vectors.test.ts`, jest), le SDK iOS (`LibsignalCrossPlatformVectorTests`, par le chiffreur de production sur la base scellée) et `:core:e2ee` Android (`LibsignalCrossPlatformVectorsTest`, idem sur le coffre transactionnel). Chaque banc rejoue aussi chaque jeu de `libsignal/legacy/` (scellé par une version ANTÉRIEURE, dont `0.105.4.vectors.json`) avec la version courante : une session persistée avant une montée survit à la montée. Chaque banc refuse aussi la même charge altérée d'un octet. La garde `__tests__/ci/libsignal-version-alignment.test.ts` exige que le champ `libsignal` du fichier et les quatre déclarations du dépôt (passerelle, shared, `packages/LibSignalClient/LIBSIGNAL_VERSION`, `libs.versions.toml`) portent la même version exacte : une montée déplace le fichier courant dans `legacy/`, puis le régénère (règle : `decisions/2026-11-09-une-montee-de-libsignal-est-un-seul-lot-sur-les-quatre-plateformes-17113.md`).

## `author-ink.vectors.json` (#17879)

- La règle de lisibilité de la couleur d'auteur (`utils/author-ink.ts`, `legibleTint`) : `ink` (l'encre de chaque schéma), `backgrounds` (les 8 fonds mesurés par schéma : surface, carte, trois arrêts du fil, trois arrêts sous la lueur), `aa` (4,5), `step` (0,04) et `vectors` = `{ scheme, tint, expected }` pour la palette entière × les deux schémas (**78 couples**). **Générés** en exécutant la loi TS sur les fonds du web (`apps/web/src/lib/view/author-ink.ts`). Rejoués par `__tests__/author-ink.test.ts` (et son contrôle de contraste indépendant), par le web (`author-ink.test.ts`, qui rougit si un fond bouge), puis par les miroirs iOS (`AuthorInkSharedVectorTests`, loi `AuthorInk`, #17865) et Android (`AuthorInkSharedVectorsTest` dans `:sdk-core`, loi `AuthorInk`, #17876), qui lisent ce fichier par chemin relatif : la loi TS ne peut pas bouger sans qu'un des trois miroirs rougisse.

## `e2ee-content/` et `e2ee-signal/` (#18940)

- Ce que libsignal chiffre dans une conversation `e2ee`, à l'octet près : le contenu d'un message (`E2EEContent` v1,
  `content.vectors.json`), les signaux (`E2EESignal` v1, `../e2ee-signal/signal.vectors.json`) et le remplissage par espaces
  (`padding.vectors.json`). Chaque cas donne l'objet, ses octets canoniques (base64 standard avec remplissage) et le clair
  rempli ; des cas de VERDICT (version future, auteur absent ou partiel, JSON tronqué, conversation étrangère…) donnent
  l'issue de l'ouverture. Les `canonicalJson` sont **écrits à la main** d'après ce que l'iPhone écrit
  (`E2EEContent.swift`, `E2EESignal.swift`), jamais générés par la loi TS (`types/e2ee-content.ts`). Rejoués par
  `__tests__/e2ee-content.test.ts` ; iOS et Android les rejouent par chemin relatif (mode d'emploi :
  `e2ee-content/README.md`).

## `e2ee-device-verification/` (#18906, #19153, #19181)

- La confirmation d'un appareil par code court et le registre de confiance de mes appareils, dont chaque entrée est signée par son auteur : `sas-v1.vectors.json` (RFC 5869 A.1/A.3, codes et accusés, propriétés, négatifs, options en carré dont `carre-avec-rejet`), `sas-emoji-v1.json` (table des 64 emoji dérivée de Matrix, Apache-2.0, **modifiée par Meeshy**, texte de licence `LICENSE-sas-emoji.txt`), `trust-ledger-v1.cases.json` (encodage signé, 8 + 12 vecteurs de signature XEdDSA à signatures fixes, ordre total, 85 cas aux attendus **écrits à la main**, dont huit clairs BRUTS à analyser en JSON strict et neuf qui fixent aussi ce qu'un appareil TRANSMET et s'il peut ADMETTRE — ces attendus-là marqués « en revue », #19183) et `upstream/` (la table amont, copie conforme, pour régénérer sans réseau). **Générés** par `node scripts/generate-device-verification-vectors.mjs` (et ses modules `scripts/device-verification-vectors/`) avec `@signalapp/libsignal-client` ; `--check` compare à l'octet (témoin `__tests__/ci/device-verification-vectors-regenerate.test.ts`). Clés de TEST seulement. Rejoués par la référence TS, la passerelle, le SDK iOS, `:core:e2ee` Android et le web, par chemin relatif ; détail et statut de chaque partie dans le README du dossier. Spécification : `docs/superpowers/specs/2026-11-17-e2ee-ajout-appareil-par-code.md`.

## `sticker-pairing/` (#22857)

- `sticker-pairing.vectors.json` — la loi d'appariement des stickers à deux (`utils/sticker-pairing.ts`). `pairings` : `{ _label, input: [message], expected: [appariement] }`, les messages d'une conversation du plus ancien au plus récent et l'appariement de chacun, à la même place (`none`, `open { awaits: [moitié] }`, `absorbed { intoId }`, `completed { byId }`, `fusion { key, withId, authorA, authorB }`). `awaited` : `{ _label, input: { messages, viewerId }, expected: { messageId, complements: [moitié] } | null }`, la moitié que le lecteur est invité à compléter et les moitiés qui la complètent. Un message est `{ id, senderId, replyToId, halves: [moitié] }`, une moitié `{ key, role }` : un sticker en porte une par combinaison où il entre. **Écrits à la main** — un oracle indépendant de la loi TS, jamais généré en l'exécutant. Rejoués par `__tests__/sticker-pairing.test.ts` et par le miroir Swift (`StickerPairingLaw`, `StickerPairingVectorTests`, MeeshySDK), par chemin relatif ; `sdk-tests.yml` se déclenche sur ce dossier.

## `sticker-size/` (#22875)

- `sticker-size.vectors.json` — la taille d'un sticker en conversation (`utils/sticker-size.ts`). `cases` : `{ _label, input: { gauge: small | medium | large | null, fused, conversationWidth, unit? }, expected }`, le côté du sticker en points ou en pixels CSS. **Calculés à part** de la loi TS, jamais générés en l'exécutant. Rejoués par `__tests__/sticker-size.test.ts` et par le miroir Swift (`StickerSizeLaw`, `StickerSizeVectorTests`, MeeshySDK), par chemin relatif ; `sdk-tests.yml` se déclenche sur ce dossier.

## `sticker-moment/` (#23125)

- `sticker-moment.vectors.json` — le sticker du moment (`types/sticker-moment.ts`, `utils/sticker-moment.ts`). `catalogue` : les 58 faces de `core.json` (clé `q`), dans son ordre — le test TS exige qu'elles y soient. `readings` : `{ _label, input: { at, timeZone, weather? }, expected }`, ce que le moment lit depuis l'instant et le fuseau de l'appareil (jour ISO, heure pile la plus proche, moment de la journée, mois, saison par l'hémisphère du fuseau, fête « MM-JJ », météo). `hemispheres` : le fuseau → `nord` / `sud`. `faces` : une face valide porte exactement une dimension connue. `now` : les entrées (par défaut `catalogue`) → les identifiants du moment, de la fête à la météo, l'ordre du catalogue ensuite. **Écrits à la main** (les jours de la semaine vérifiés par `date`), jamais générés en exécutant la loi. Rejoués par `__tests__/sticker-moment.test.ts` et par le miroir Swift (`StickerMoment`, `StickerMomentVectorTests`, MeeshySDK), par chemin relatif ; `sdk-tests.yml` se déclenche sur ce dossier.

## `sticker-combinations/` (#22857)

- `sticker-combinations.vectors.json` — la table des combinaisons de stickers (`utils/sticker-combinations.ts`). `tables` : ce qu'une table admet, ce qu'elle refuse avec sa raison, et les moitiés de chaque sticker. `fusions` : le sticker entier d'une clé. `completing` : les stickers à proposer en premier pour des compléments. `catalogue` : les combinaisons que le catalogue Meeshy déclare sur ses entrées (`u: { key, role }`). **Écrits à la main.** Rejoués par `__tests__/sticker-combinations.test.ts` et par le miroir Swift (`StickerCombinationTable`, `StickerCombinationVectorTests`, MeeshySDK), par chemin relatif ; `sdk-tests.yml` se déclenche sur ce dossier.

## `scene-object-scale/` (#22967)

- `scene-object-scale.vectors.json` — jusqu'où un objet posé sur une scène grandit et rapetisse (`utils/scene-object-scale.ts`, miroir de `SceneObjectScalePolicy.swift`) : aucun plafond, un plancher quand le plus petit côté RENDU vaut 5 pixels de la scène 1080 × 1920, et le cadrage du FOND borné à 0,3–4. `constants` : `{ minimumRenderedSide, backgroundRange }`. `floor`, `settled` (geste), `entered` (saisie), `settledBackground` et `sanitized` (lecture) : `{ _label, input, expected }`, une valeur illisible écrite en chaîne (`"NaN"`, `"Infinity"`, `"-Infinity"`). **Écrits à la main** d'après la règle Swift, jamais générés en exécutant la loi TS. Rejoués par `__tests__/scene-object-scale.test.ts`, par le miroir Swift (`SceneObjectScaleVectorTests`, MeeshySDK) et par le miroir Kotlin (`SceneObjectScaleVectorParityTest`, `:core:model`), par chemin relatif (#23045) ; `sdk-tests.yml` et `android.yml` se déclenchent sur ce dossier.

## `imager/` (#25964)

- Les quatre lois de l'atelier « Imager » : `facets.vectors.json` (sections et facettes offertes, toucher, facette qui reste ouverte), `parts.vectors.json` (exporter en tout ou partie), `link.vectors.json` (détection, formes, texte et mots d'un lien) — **écrits à la main** — et `framing.vectors.json` (cadrage d'un visuel), calculé d'après `MessageCardFraming.swift` indépendamment de la loi TypeScript. Rejoués par le web (`apps/web/src/lib/export/imager-vectors.test.ts`), iOS (`ImagerVectorTests`, MeeshySDK) et Android (`ImagerVectorsTest`, `:core:model`), par chemin relatif. Contrat : `docs/product/imager-vue-finale.md`.

## `kernel-names.vectors.json` (#26578)

- Le nom d'un élément du Kernel (`apps/web/src/lib/kernel/kernel-names.ts` ; sur iPhone `KernelIncomingName` et `KernelManifest.shownName`). `chosen` : le nom qu'une personne a choisi, ou `null` si une app l'a fabriqué. `shown` : ce qui se montre, `{photo}`, `{video}`, `{audio}` et `{document}` valant le mot de la langue de l'interface. `free` : le même nom, numéroté s'il est pris. Rejoués sur le web par `apps/web/src/lib/kernel/kernel-names.test.ts`. À rejouer sur iOS (`KernelNameVectorTests`) et sur Android (`KernelNameLawTest`, `:core:kernel`) : tant que l'un de ces tests manque dans l'arbre, rien n'y tient la loi de cette app.
