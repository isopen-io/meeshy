import SwiftUI
import PhotosUI
import MeeshySDK

// Extrait de `ConversationView.swift` (3 029 lignes, qui interdit d'AJOUTER à un fichier hors budget).
// Le lot #4823 ajoute une porte de présentation à cet état : on extrait
// d'abord, on ajoute ensuite. Responsabilité tenue ici : l'ÉTAT du composer
// de conversation — pièces en attente, pickers, lieu, langue, réponse et
// édition — et rien d'autre. Les vues qui le lisent restent chez elles.

struct ConversationComposerState {
    /// Plafond de sélection média du composer de conversation.
    ///
    /// Relevé de 10 à 199. Le planner ne découpe PAS par lot:
    /// `MultiAttachmentSendPlanner` produit UNE bulle par type (audio /
    /// visuel), donc 199 photos restent un seul message — la montée de plafond
    /// ne multiplie pas les bulles, elle lève juste la contrainte de saisie.
    /// L'envoi lui-même est borné par la concurrence d'upload, pas par ce
    /// nombre (cf. `TusUploadManager.maxConcurrent`).
    ///
    /// Cette dernière phrase n'est vraie que: la boucle
    /// d'upload attendait chaque fichier avant de lancer le suivant, donc le
    /// pool de l'acteur ne dépassait jamais un actif et 199 photos partaient
    /// l'une après l'autre. `sendMessageWithAttachments` confie désormais le
    /// groupe entier au manager, qui borne réellement.
    static let maxMediaSelection = 199

    var showOptions = false
    /// Le refus d'un fichier choisi (#22103) : l'alerte le nomme et rouvre le sélecteur.
    var fileImportIssue: FileImportIssue? = nil
    /// « Choisir un autre fichier » touché : la porte Fichier attend que
    /// l'alerte ait quitté l'écran (`alertHasLeft`).
    var fileDoorAfterAlert = false
    /// Les imports de fichiers en file, copiés un à un hors du fil principal (#22103).
    var pendingFileImports: [FileImportRequest] = []
    /// Les pièces du Kernel annoncées, dans l'ordre des coches : chacune entre à son tour (#22931).
    var kernelArrivals = KernelArrivalQueue()
    /// Vrai de l'apparition d'une feuille d'attachement (Sources, invité) à la
    /// FIN de sa fermeture : l'alerte d'un refus ne se présente pas dessous.
    var attachmentSheetOnScreen = false
    @Indirect var forwardMessage: Message? = nil
    /// **Transfert groupé (#4005).** Vide pour les DEUX sites d'ouverture
    /// historiques (longpress simple, swipe) — `forwardMessage` seul porte
    /// alors tout. Non vide UNIQUEMENT depuis le mode sélection multiple :
    /// `endSelectionMode()`-adjacent, posée puis effacée avec
    /// `forwardMessage` par le MÊME `onDismiss` de la feuille.
    var forwardAdditionalMessages: [Message] = []
    /// **La PIÈCE transférée seule** (#9914, #10947, V2) — posée par le menu
    /// d'une pièce avec `forwardMessage` ; `nil` = tout le message. Effacée par
    /// la fermeture de l'écran de partage.
    var forwardPieceId: String? = nil
    /// **Le transfert demandé depuis le plein écran** (#12420), RETENU le temps
    /// que la galerie se referme — même course que `pendingComposeTarget`.
    @Indirect var pendingForward: (message: Message, pieceId: String)? = nil
    /// **« Ajouter au Kernel » demandé depuis la feuille « Envoyer »** (#26192), RETENU jusqu'à ce qu'elle soit
    /// démontée : la feuille du Kernel ne se présente pas par-dessus.
    @Indirect var pendingKernelKeep: (message: Message, pieceId: String?)? = nil
    /// La cible de « Composer » — le média reçu que la porte va semer.
    /// Non-nil = la porte est présentée.
    @Indirect var composeMediaTarget: ComposerSeedTarget? = nil
    /// La même cible, RETENUE le temps qu'une feuille se referme.
    ///
    /// Le second déclencheur de « Composer » vit dans la feuille de transfert,
    /// et présenter un plein écran pendant qu'une feuille se démonte est la
    /// course que ce dépôt a déjà payée (« Attempt to present … which is
    /// already presenting »). La promotion se fait donc dans l'`onDismiss` de
    /// la feuille — la primitive SwiftUI prévue pour ce cas exact, là où un
    /// délai n'est qu'un pari.
    @Indirect var pendingComposeTarget: ComposerSeedTarget? = nil
    var showConversationInfo = false

    /// Un geste du plein écran attend d'être repris par le FIL (#25189).
    var hasDeferredHandoff: Bool { pendingComposeTarget != nil || pendingForward != nil }

    /// Le plein écran est DÉMONTÉ : le meuble et l'écran de partage peuvent
    /// prendre sa place. Appelé par la fermeture de la galerie du fil, ou par
    /// celle de la fiche quand la galerie s'ouvrait par-dessus elle.
    mutating func promoteDeferredHandoffs() {
        if let attendue = pendingComposeTarget {
            pendingComposeTarget = nil
            composeMediaTarget = attendue
        }
        if let attendu = pendingForward {
            pendingForward = nil
            forwardAdditionalMessages = []
            forwardPieceId = attendu.pieceId
            forwardMessage = attendu.message
        }
    }

    // Popup consentement vocal à l'envoi d'audio: proposé UNE
    // fois par session de conversation ; quelle que soit la décision, l'envoi
    // repart — le refus envoie l'audio sans transcription/traduction.
    var showVoiceAutoTranslateConsent = false
    var voiceConsentPromptedThisSession = false
    
    // Attachment state
    var pendingAttachments: [MessageAttachment] = []
    var pendingMediaFiles: [String: URL] = [:]
    /// Les pièces sorties du Kernel (#22449) : leur seule copie vit dans tmp,
    /// jamais dans le brouillon durable, et part avec la conversation.
    var kernelPieceIds: Set<String> = []
    var pendingThumbnails: [String: UIImage] = [:]
    /// Les stickers choisis dans le tiroir (#21962) : chacun part comme son
    /// propre message-sticker quand on envoie, jamais comme une photo.
    var pendingStickers: [PendingSticker] = []
    var isLoadingMedia = false

    /// In-flight attachment preparations (decompression → compression →
    /// thumbnailing → ThumbHash). Each entry renders an `AttachmentLoadingTile`
    /// in the composer tray until it transitions to `.ready`, at which point
    /// the result is moved into `pendingAttachments`/`pendingMediaFiles`/
    /// `pendingThumbnails` and the handle is dropped from this array.
    var preparingAttachments: [PreparingAttachment] = []
    
    // Pickers
    var showPhotoPicker = false
    var showCamera = false
    var showFilePicker = false
    /// #10006 — la feuille « Partager dans … » d'un invité dont le lien
    /// restreint les familles : elle remplace le sélecteur de fichiers libre.
    var showGuestAttachmentSheet = false
    var selectedPhotoItems: [PhotosPickerItem] = []
    /// True while `selectedPhotoItems` is being primed with the recent-media
    /// strip's multi-selection before presenting the PhotosPicker. Priming
    /// fires the selection onChange once — this flag swallows that echo so
    /// items are only ingested when the user actually confirms in the picker.
    var photoPickerPriming = false
    /// Pièce de la zone → `PHAsset.localIdentifier` dont elle vient (#9683),
    /// pour les médias venus de la grille ou du sélecteur système. Ne fait
    /// foi que pour les pièces VIVANTES : lire `attachedLibraryAssetIds`.
    var libraryAssetLinks: [String: String] = [:]
    /// Les assets JOINTS que le sélecteur système a reçus cochés à son
    /// ouverture (#9697) : ceux qui n'en reviennent pas ont été décochés.
    var pickerPreselectedAttached: [String] = []
    /// Pièce de la zone → média Meeshy dont elle vient (`SourcePieceKey`, #22448) : l'onglet Meeshy numérote ses
    /// tuiles jointes et les retire au second toucher. Hors de `libraryAssetLinks`, que lit le sélecteur système.
    var sourcePieceLinks: [String: String] = [:]
    
    // Location & Upload
    var isLoadingLocation = false
    /// Les lots de pièces jointes en vol — plusieurs à la fois (#14696).
    var uploads = ComposerUploadLedger()
    var isUploading: Bool { uploads.isUploading }
    var showLocationPicker = false
    /// Lieu choisi via le picker, en attente d'envoi. `SharedPlace` porte le
    /// nom et l'adresse — `MessageAttachment.location` ne les portait pas et
    /// n'est plus le véhicule (Task 11/12).
    var pendingPlace: SharedPlace? = nil
    
    /// La langue dans laquelle le prochain message part. Elle naît sur celle de l'interface ; à l'ouverture, la
    /// conversation la remet à la loi (`ConversationWritingLanguage`, #26727) : brouillon repris, dernière langue
    /// écrite ici, interface. Une détection ne la change jamais : elle pose la question à l'envoi.
    var selectedLanguage: String = DefaultComposerLanguage.resolve()

    // Reply & Edit
    @Indirect var pendingReplyReference: ReplyReference? = nil
    /// **La pièce que la réponse en attente cite** (#9908) — posée par
    /// « Répondre » du menu d'une pièce. Elle ne voyage que tant que la citation
    /// la NOMME encore (`MessagePieceTarget.replyAnchor`).
    var pendingReplyPieceId: String? = nil
    /// **La porte de focus du composer** (#6003), liée à
    /// `UniversalComposerBar.focusTrigger`. Levée par `requestReplyFocus`,
    /// remise à `false` par la barre dès qu'elle a pris le focus.
    var focusRequested = false
    /// **La porte du plateau des pièces jointes**, liée à `UniversalComposerBar.attachmentsTrigger`.
    /// Levée par l'appui long sur la caméra d'une ligne d'ami, remise à `false` par la barre.
    var attachmentsRequested = false
    var editingMessageId: String? = nil
    var editingOriginalContent: String? = nil
    /// **Le brouillon en cours au moment d'entrer en édition (#4003).** Sans
    /// lui, `beginEdit` écrase silencieusement ce que l'auteur était en train
    /// de composer, et `cancelEdit`/`submitEdit` ne pouvaient rien restituer.
    /// Posé UNE fois par `beginEdit` (jamais réécrit tant qu'une édition est
    /// en cours), consommé et effacé par `cancelEdit`.
    var draftBeforeEdit: String? = nil
    /// #24359 (H2) — la langue sur laquelle l'édition s'est ouverte (celle du
    /// message), et celle du brouillon, rendue quand l'édition se termine.
    var editingOpenedLanguage: String? = nil
    var languageBeforeEdit: String? = nil

    // Reply attachment preview
    var previewMedia: PreviewMedia? = nil

    // Misc Pickers
    var showContactPicker = false
    /// La feuille « Nouveau sondage » (#12640), ouverte par la tuile du (+).
    var showPollComposer = false
    /// Le sondage commencé, gardé tant que la conversation est ouverte.
    let pollDrafts = PollDraftKeeper()
    /// Palette de stickers (#4823) — présentée en feuille depuis la tuile
    /// « Sticker » du carrousel ; ce qu'elle rend part comme un MESSAGE (voir
    /// `ConversationView+Sticker.swift`), jamais dans le champ de texte.
    var showStickerPicker = false
}

extension ConversationComposerState {
    /// Ouvre une porte du composeur demandée de l'extérieur de la conversation.
    mutating func open(_ door: ConversationComposerDoor) {
        switch door {
        case .camera: showCamera = true
        case .attachments: attachmentsRequested = true
        case .keyboard: focusRequested = true
        }
    }

    /// Délai avant de lever le clavier pour une réponse (#6003). Nul pour un
    /// geste sur la conversation déjà à l'écran ; à l'ouverture d'une
    /// conversation poussée pour répondre, il laisse la transition de
    /// navigation se terminer — un focus posé pendant la poussée est perdu.
    static func replyFocusDelay(openingConversation: Bool) -> TimeInterval {
        openingConversation ? 0.45 : 0
    }

    /// **Ce que la conversation garde comme brouillon** (#10807). En édition, le
    /// champ porte le message MODIFIÉ, qui n'est pas un brouillon : le persister
    /// affichait « Brouillon : … » dans la liste. Ce qui se garde alors est ce
    /// que l'auteur composait avant d'entrer en édition — rien s'il n'avait rien.
    func persistedDraftText(composing text: String) -> String {
        editingMessageId == nil ? text : (draftBeforeEdit ?? "")
    }

    /// **Le point d'entrée UNIQUE en mode édition (#4003).** Le brouillon en
    /// cours et sa langue sont sauvegardés une seule fois, même quand on passe
    /// d'un message édité à un autre ; la pastille s'ouvre sur la langue du
    /// MESSAGE (#24359, H2).
    mutating func beginEdit(_ messageId: String, content: String, language: String?, draft: String) {
        if editingMessageId == nil {
            draftBeforeEdit = draft
            languageBeforeEdit = selectedLanguage
        }
        let opened = ComposerEditLanguage.opening(messageLanguage: language, current: selectedLanguage)
        editingMessageId = messageId
        editingOriginalContent = content
        editingOpenedLanguage = opened
        selectedLanguage = opened
    }

    /// Termine l'édition et rend le brouillon d'avant (#4003) ; la langue du
    /// brouillon revient avec lui (#24359).
    mutating func endEdit() -> String {
        let draft = draftBeforeEdit ?? ""
        if let languageBeforeEdit { selectedLanguage = languageBeforeEdit }
        editingMessageId = nil
        editingOriginalContent = nil
        draftBeforeEdit = nil
        languageBeforeEdit = nil
        editingOpenedLanguage = nil
        return draft
    }

    /// La langue que l'édition déclare : celle choisie, si elle a changé.
    var declaredEditLanguage: String? {
        ComposerEditLanguage.declared(chosen: selectedLanguage, opened: editingOpenedLanguage)
    }

    /// L'édition part si le texte OU la langue a changé.
    func editSubmits(_ content: String) -> Bool {
        ComposerEditLanguage.submits(content: content, originalContent: editingOriginalContent,
                                     declaredLanguage: declaredEditLanguage)
    }

    /// Les pièces de la zone d'attachement, prêtes puis en préparation.
    var liveAttachmentIds: [String] {
        pendingAttachments.map(\.id) + preparingAttachments.map(\.id)
    }

    /// Ce que porte la zone et que le (+) compte : les pièces, et les stickers
    /// choisis dans le tiroir.
    var zonePieceCount: Int {
        liveAttachmentIds.count + pendingStickers.count
    }

    /// Les stickers de la zone, dans l'ordre du choix, remis à l'envoi : la
    /// zone se vide dans le même geste.
    /// Retire des pièces de la zone, prêtes ou en préparation, avec leurs vignettes et leur marque de Kernel ;
    /// rend leurs fichiers, que l'hôte efface.
    mutating func detach(_ gone: Set<String>) -> [URL] {
        pendingAttachments.removeAll { gone.contains($0.id) }
        withdrawPreparations(gone)
        gone.forEach { pendingThumbnails.removeValue(forKey: $0) }
        kernelPieceIds.subtract(gone)
        return gone.compactMap { pendingMediaFiles.removeValue(forKey: $0) }
    }

    mutating func takePendingStickers() -> [PendingSticker] {
        defer { pendingStickers = [] }
        return pendingStickers
    }

    /// Les assets de la photothèque déjà dans la zone (#9683), DÉRIVÉS d'elle :
    /// retirer une pièce, la voir échouer ou l'envoyer libère sa tuile.
    var attachedLibraryAssetIds: [String] {
        RecentMediaAttachmentLink.attachedAssetIds(links: libraryAssetLinks, liveAttachmentIds: liveAttachmentIds)
    }

    mutating func linkLibraryAsset(_ assetId: String, to attachmentId: String) {
        libraryAssetLinks = RecentMediaAttachmentLink.linking(
            assetId, to: attachmentId, in: libraryAssetLinks, liveAttachmentIds: liveAttachmentIds
        )
    }

    /// La pièce prête de la zone qui vient de cet asset, si la retouche sait l'ouvrir.
    func retouchablePiece(ofAsset assetId: String) -> ComposerRetouchPiece? {
        ComposerRetouchSeries.candidates(attachments: pendingAttachments, files: pendingMediaFiles)
            .first { libraryAssetLinks[$0.attachmentId] == assetId }
    }

    /// Les pièces de la zone venues de cet asset, prêtes ou en préparation.
    func pieceIds(ofAsset assetId: String) -> [String] {
        liveAttachmentIds.filter { libraryAssetLinks[$0] == assetId }
    }

    /// La pièce retouchée prend l'asset à son compte : la grille le marque joint. Rend les pièces qu'elle remplace (un
    /// GIF, ou une originale encore en préparation), que l'hôte retire. `nil` : aucun asset, rien ne se lie.
    mutating func replaceLibraryAsset(_ assetId: String?, with attachmentId: String) -> [String] {
        guard let assetId else { return [] }
        let replaced = pieceIds(ofAsset: assetId).filter { $0 != attachmentId }
        linkLibraryAsset(assetId, to: attachmentId)
        return replaced
    }

    /// Arme le retour du sélecteur système (#9697) et rend ce qu'il doit
    /// montrer coché : les assets joints d'abord, puis la sélection de la
    /// grille.
    mutating func primePickerPreselection(selection: [String]) -> [String] {
        let preselection = RecentMediaAttachmentLink.pickerPreselection(
            attached: attachedLibraryAssetIds, selection: selection, limit: Self.maxMediaSelection
        )
        pickerPreselectedAttached = RecentMediaAttachmentLink.preselectedAttached(
            attached: attachedLibraryAssetIds, preselection: preselection
        )
        return preselection
    }

    /// Les pièces que le sélecteur système vient de décocher (#9697). Désarme
    /// le retour : l'écho de la remise à zéro de la sélection ne retire rien.
    mutating func consumePickerDeselection(returned: [String?]) -> [String] {
        let preselected = pickerPreselectedAttached
        pickerPreselectedAttached = []
        return RecentMediaAttachmentLink.deselectedAttachmentIds(
            links: libraryAssetLinks, liveAttachmentIds: liveAttachmentIds,
            preselected: preselected, returned: returned
        )
    }

    /// Un brouillon restauré retrouve ses pièces ET la carte pièce → asset
    /// (#9697) : la grille les marque encore, et ne les reprend pas.
    mutating func adoptRestoredDraft(attachments: [MessageAttachment], files: [String: URL], assetLinks: [String: String]) {
        pendingAttachments = attachments
        pendingMediaFiles = files
        libraryAssetLinks = assetLinks
    }

    /// Replaces the audio attachment `attachmentId` in place with the freshly
    /// edited recording. Editing a media attachment must never spawn a second
    /// tray chip — this mirrors the image editor's replace-by-id contract
    /// (`pendingAttachments[idx] = …`). Returns the now-stale audio file URL so
    /// the caller can delete it from disk.
    @discardableResult
    mutating func applyEditedAudio(attachmentId: String, editedURL: URL, durationMs: Int) -> URL? {
        let staleURL = pendingMediaFiles[attachmentId]
        let duration = max(durationMs, 500)
        pendingMediaFiles[attachmentId] = editedURL
        if let index = pendingAttachments.firstIndex(where: { $0.id == attachmentId }) {
            pendingAttachments[index] = MessageAttachment(
                id: attachmentId,
                mimeType: "audio/mp4",
                duration: duration,
                channels: 2,
                thumbnailColor: pendingAttachments[index].thumbnailColor
            )
        } else {
            pendingAttachments.append(
                MessageAttachment(id: attachmentId, mimeType: "audio/mp4", duration: duration, channels: 2)
            )
        }
        return staleURL == editedURL ? nil : staleURL
    }

    /// **La vidéo éditée REMPLACE la pièce jointe en attente** (#8443) — même
    /// contrat que l'audio : remplacement par id, jamais un second chip. Le
    /// résultat de l'éditeur était jeté et la vidéo d'origine partait.
    ///
    /// `didEdit == false` ⇒ rien ne change : l'éditeur rend alors la source
    /// elle-même. Rend l'URL devenue orpheline pour que l'appelant la supprime.
    @discardableResult
    mutating func applyEditedVideo(attachmentId: String, result: VideoEditResult) -> URL? {
        let issue = PendingVideoEditReplacement.apply(result, to: attachmentId,
                                                      files: pendingMediaFiles,
                                                      attachments: pendingAttachments)
        pendingMediaFiles = issue.files
        pendingAttachments = issue.attachments
        return issue.staleURL
    }

    /// **La loi de transfert, relue au moment d'ouvrir l'écran** (#25346) : un
    /// message seul qui ne part pas DANS Meeshy (E2EE, avis, envoi raté) ouvre
    /// l'écran sans destinataire, pour son « Partager ». Une sélection part dans
    /// Meeshy ou ne s'ouvre pas.
    func sendsInMeeshy(authority: ConversationMenuAuthority) -> Bool {
        guard let message = forwardMessage, forwardAdditionalMessages.isEmpty else { return true }
        return MessageRowOffer.of(message, authority: authority).canForward
    }

    /// La feuille « Envoyer » se referme : ni message ni pièce ne survivent.
    mutating func closeForward() {
        forwardMessage = nil
        forwardPieceId = nil
    }

    /// **La feuille « Envoyer » offre-t-elle « Ajouter au Kernel » ?** (#26192) — la loi du menu de ce qu'on envoie :
    /// celle de la pièce choisie, sinon celle du message. Une sélection de plusieurs messages ne l'offre pas.
    func offersKernelKeep(menu: MessageMenuContext) -> Bool {
        guard let message = forwardMessage, forwardAdditionalMessages.isEmpty else { return false }
        guard let pieceId = forwardPieceId else { return MessageActionResolver.offersKernelKeep(menu) }
        guard let piece = message.attachments.first(where: { $0.id == pieceId && $0.type != .location }) else { return false }
        let isProtected = MessagePieceTarget.isProtected(piece, in: message)
        return MessagePieceMenu.actions(.init(isProtected: isProtected, menu: menu)).contains(.keepInKernel)
    }

    /// **L'écran de partage reçoit ces messages, dans l'ordre du fil** : le
    /// premier ouvre la feuille, les autres l'accompagnent. Le site unique de la
    /// barre de sélection, de la ligne de l'auteur d'un bloc (#24913) et de
    /// « Envoyer » dans « Plus… » (#25346). Rien ne s'ouvre quand aucun ne sort
    /// (#9573) ; un message SEUL qui ne sort que hors de Meeshy ouvre la feuille
    /// pour son « Partager ». Une pièce d'un transfert précédent ne survit pas.
    @discardableResult
    mutating func forward(_ messages: [Message]) -> Bool {
        guard let first = messages.first else { return false }
        let sharesAlone = messages.count == 1 && first.exitOffer.offers(.share)
        guard MessageExitOffer.selectionOffersForward(messages) || sharesAlone else { return false }
        forwardPieceId = nil
        forwardAdditionalMessages = Array(messages.dropFirst())
        forwardMessage = first
        return true
    }
}
