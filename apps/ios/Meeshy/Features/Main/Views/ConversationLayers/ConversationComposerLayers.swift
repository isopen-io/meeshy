import SwiftUI
import PhotosUI
import Contacts
import MeeshySDK
import MeeshyUI

/// **Le composeur de la conversation, en vue NOMINALE** (LOT-10). Il possède le
/// vumètre (`ComposerAudioHost`) et le texte (`ComposerTextHost`) — leurs seuls
/// abonnés — et reçoit la barre en closure : l'hôte la construit
/// (`composerBar`), cette vue ne fait que la ranger sous ses animations, son
/// armement de contagion de citation et son repli.
///
/// Aucune valeur de vue n'est stockée ici : des primitives, une struct de clés
/// `Equatable` et des closures.
struct ConversationComposerCore: View {
    let recorder: AudioRecorderManager
    let composerText: ConversationComposerTextModel
    let isFocusedOrRequested: Bool
    let replyToId: String?
    let animationKeys: ComposerBarAnimationKeys
    let bar: (Binding<String>, Bool, TimeInterval, [CGFloat]) -> UniversalComposerBar
    let onReplyRoute: (String?) -> Void
    /// L'id de la conversation : son repli se retient (#16341).
    var foldMemoryKey: String? = nil
    /// Ce que la barre MONTRE (#24328) : à clé égale, la passe de l'hôte ne la reconstruit pas.
    /// Sans clé, chaque passe la reconstruit, comme avant.
    var barKey: ConversationComposerBarKey? = nil

    var body: some View {
        ComposerAudioHost(recorder: recorder) { isRecording, recordingDuration, audioLevels in
            ComposerTextHost(model: composerText) { textBinding in
                bar(textBinding, isRecording, recordingDuration, audioLevels)
                    .modifier(ComposerBarHostDeclaration(host: .conversation)) // SwiftUI lève la barre : le panneau tient la place du clavier
            }
            .meeshyMotion(.rise, value: animationKeys)
            .adaptiveOnChange(of: replyToId, initial: true) { _, replyToId in
                onReplyRoute(replyToId)
            }
            .foldableConversationComposer(
                isComposing: ConversationComposerFold.isComposing(
                    isFocused: isFocusedOrRequested,
                    isRecording: isRecording),
                memoryKey: foldMemoryKey)
        }
        // G6 (#24358) : les appuis longs, dits une fois par appareil à la première conversation ouverte.
        .modifier(ComposerGestureTipHost(accentColor: barKey?.accentColor ?? MeeshyColors.brandPrimaryHex))
    }
}

/// **Le cœur se compare par ce qu'il montre, jamais par ses fermetures** (#24328) : l'hôte les recrée à
/// chaque passe, et une comparaison qui les inclurait rendrait toujours « changé ». Les fermetures
/// gardées d'une passe précédente lisent l'état de l'hôte à jour ; ce qu'elles ont CALCULÉ est dans la clé.
extension ConversationComposerCore: Equatable {
    static func == (lhs: Self, rhs: Self) -> Bool {
        guard let key = lhs.barKey else { return false }
        return key == rhs.barKey
            && lhs.recorder === rhs.recorder && lhs.composerText === rhs.composerText
            && lhs.isFocusedOrRequested == rhs.isFocusedOrRequested && lhs.replyToId == rhs.replyToId
            && lhs.animationKeys == rhs.animationKeys && lhs.foldMemoryKey == rhs.foldMemoryKey
    }
}

/// Ce dont les transitions de la barre dépendent : un changement de protection,
/// d'effet ou de contagion de citation s'anime au même ressort.
struct ComposerBarAnimationKeys: Equatable {
    let ephemeralArmed: Bool
    let blurArmed: Bool
    let viewOnceArmed: Bool
    let hasAnyEffect: Bool
    let armedReplyContagion: ArmedReplyContagion?
}

/// Pickers, sheets légers et l'unique plein écran caméra du composeur.
///
/// `photoLibrary: .shared()` est requis pour la présélection : les
/// `PhotosPickerItem(itemIdentifier:)` injectés depuis la bande ne matchent les
/// assets du sélecteur que sur la photothèque partagée. **La caméra de la barre
/// prend EN PLEIN ÉCRAN, hors de toute scène**:
/// la prise rejoint le message en attente, la scène reste à un geste, par
/// « Éditer » sur la pièce posée (#9126).
struct ConversationComposerPickers: ViewModifier {
    @Environment(\.meeshyRouter) private var router
    @Binding var composerState: ConversationComposerState
    let accentColor: String
    /// La conversation et la demande « Envoyer un fichier » d'une fiche (#21910), lue par l'hôte qui observe le routeur.
    let peer: Conversation?
    let filePicker: ProfileFilePickerRequest?
    let onFileImport: (Result<[URL], Error>) -> Void
    let onCapture: (CameraResult) -> Void
    let onLocation: (SharedPlace) -> Void
    /// L'onglet Position EN LIGNE envoie aussitôt (retour porteur 27) ; la feuille garde la tuile dans la zone.
    let onLocationSend: (SharedPlace) -> Void
    let onContact: (CNContact) -> Void
    let onPhotos: ([PhotosPickerItem]) -> Void
    let poll: PollComposeContext
    /// La porte demandée depuis une ligne d'ami (`Router.pendingComposerDoor`), ouverte une fois la
    /// conversation posée, et seulement par la conversation qu'elle vise.
    let door: ConversationComposerDoorRequest?
    let conversationId: String
    /// Retire de la zone les pièces venues d'un média Meeshy (second toucher sur sa tuile, #22448).
    let onRemoveSourcePiece: (String) -> Void
    /// Les actions de création de l'onglet Meeshy que l'écrivain peut ouvrir (#23205).
    var spaceActions: Set<MeeshySpaceAction> = []
    /// L'enregistrement vocal de la barre, démarré par l'action Audio de l'onglet Meeshy.
    var onRecordAudio: () -> Void = {}
    /// Un lien partagé de la conversation, posé dans le message par la puce Liens.
    var onLink: ((String) -> Void)?
    /// Le partage EN DIRECT que le sélecteur de lieu offre (#23886) ; `nil` hors d'une conversation qui le permet.
    var liveShareOffer: LiveLocationShareOffer?
    @Environment(\.routerCommands) var routerCommands
    @EnvironmentObject private var storyViewModel: StoryViewModel
    @EnvironmentObject private var statusViewModel: StatusViewModel
    @State private var showsNewConversation = false
    @State private var drawerRelay = ComposerDrawerPagesRelay()
    @State private var inlineLibrary = ComposerInlineLibrary()

    func body(content: Content) -> some View {
        content
            .environment(\.composerDrawerPages, drawerPages)
            .environment(\.composerInlineLibrary, inlineLibrary.serving(
                limit: ConversationComposerState.maxMediaSelection,
                prepare: { composerState.primePickerPreselection(selection: $0) },
                receive: { composerState.photoPickerPriming = false; onPhotos($0) }))
            .task(id: door) { await openRequestedDoor() }
            .photosPicker(isPresented: $composerState.showPhotoPicker, selection: $composerState.selectedPhotoItems, maxSelectionCount: ConversationComposerState.maxMediaSelection, matching: .any(of: [.images, .videos]), preferredItemEncoding: .current, photoLibrary: .shared())
            .fileImporter(isPresented: $composerState.showFilePicker, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
                onFileImport(result)
            }
            .conversationCover(isPresented: $composerState.showCamera) {
                ComposerViewfinder(recordingBudget: CaptureLimits.capturedVideoMax) { result in
                    onCapture(result)
                }
                .environment(\.captureCountsDown, true)
                .environment(\.captureExit, .closeCamera)
            }
            .sheet(isPresented: $composerState.showLocationPicker) {
                LocationPickerView(accentColor: accentColor) { place in
                    onLocation(place)
                }
                .environment(\.liveLocationShareOffer, liveShareOffer)
            }
            .sheet(isPresented: $composerState.showContactPicker) {
                ContactPickerView(
                    onSelect: { contact in
                        onContact(contact)
                        composerState.showContactPicker = false
                    },
                    onCancel: { composerState.showContactPicker = false }
                )
            }
            .sheet(isPresented: $composerState.showPollComposer) {
                PollComposeSheet(context: poll, accentColor: accentColor)
            }
            .sheet(isPresented: $showsNewConversation) {
                NewConversationView()
                    .environmentObject(statusViewModel)
                    .presentationDetents([.large])
                    .presentationDragIndicator(.visible)
                    .closesForConversationOpening(.sheet)
            }
            .adaptiveOnChange(of: composerState.selectedPhotoItems) { _, items in
                onPhotos(items)
            }
            .task { await openRequestedFilePicker() }
            .adaptiveOnChange(of: filePicker) { _, request in
                if request != nil { Task { await openRequestedFilePicker() } }
            }
    }

    /// Les onglets du panneau d'ajout EN LIGNE (#22694) : les mêmes vues que les feuilles ci-dessous, montées
    /// sous la barre, le sondage et la carte compris (écran P5, #22112).
    ///
    /// Posées à chaque passe, elles restent ÉGALES tant que ce qu'elles montrent ne change pas (#24328) :
    /// le relais reçoit le dernier constructeur, et la barre n'est plus invalidée par l'environnement.
    private var drawerPages: ComposerDrawerInlinePages {
        drawerRelay.onContact = onContact
        drawerRelay.page = { [composerState = $composerState] tab in
            guard ComposerDrawerInlinePages.conversationTabs.contains(tab) else { return nil }
            switch tab {
            case .contact:
                return ComposerBarSlot.erase(ComposerContactsPage(tint: Color(hex: accentColor), onSelect: onContact,
                                                                  onSystemPicker: { composerState.wrappedValue.showContactPicker = true }))
            case .meeshy:
                return ComposerBarSlot.erase(SourcesSheet(onPick: { onFileImport(.success($0)) })
                    .environment(\.composerSourcePieces, ComposerSourcePieces(
                        attached: composerState.wrappedValue.attachedSourcePieceKeys, remove: onRemoveSourcePiece))
                    .environment(\.composerMeeshySpaceActions, ComposerMeeshySpaceActions(permitted: spaceActions,
                                                                                          perform: performSpaceAction))
                    .environment(\.composerConversationLinks, onLink.map {
                        ComposerConversationLinks(conversationId: conversationId, accentHex: accentColor, onLink: $0)
                    }))
            case .kernel:
                return ComposerBarSlot.erase(MyKernelPage(
                    onKernelPick: { composerState.wrappedValue.receive($0) }))
            case .poll:
                return ComposerBarSlot.erase(PollComposeSheet(context: poll, accentColor: accentColor, inline: true))
            case .location:
                return ComposerBarSlot.erase(LocationPickerView(accentColor: accentColor, inline: true) { onLocationSend($0) }
                    .environment(\.liveLocationShareOffer, liveShareOffer))
            case .recents, .gallery, .stickers, .emoji: return nil
            }
        }
        return drawerRelay.pages(served: ComposerDrawerInlinePages.conversationTabs, identity: .conversation(
            accentColor: accentColor, conversationId: conversationId, spaceActions: spaceActions,
            offersLinks: onLink != nil, offersLiveShare: liveShareOffer != nil, pollLanguage: poll.originalLanguage,
            attachedSourcePieces: composerState.attachedSourcePieceKeys))
    }

    /// Chaque action de l'onglet Meeshy ouvre le parcours qui existe déjà (#23205) : la caméra du composer,
    /// l'enregistrement de la barre, le composer de publication de la racine — dont la story, le réel et le post
    /// se choisissent à l'envoi —, la nouvelle conversation.
    private func performSpaceAction(_ action: MeeshySpaceAction) {
        switch action {
        case .takePhoto: composerState.open(.camera)
        case .recordAudio: onRecordAudio()
        case .createStory, .createReel, .createPost: storyViewModel.showStoryComposer = true
        case .createConversation: showsNewConversation = true
        }
    }

    /// Consommée à l'ouverture ET à chaud (la directe déjà à l'écran ne se recrée pas) : une seule fois, par la seule
    /// directe visée, et une fois la feuille de profil fermée et la conversation entrée.
    private func openRequestedFilePicker() async {
        guard ProfileFilePickerIntent.opens(router?.pendingFilePicker, conversationType: peer?.type,
                                            participantUserId: peer?.participantUserId) else { return }
        router?.pendingFilePicker = nil
        guard await cancellableSleep(for: ProfileFilePickerIntent.settleDelay), !Task.isCancelled else { return }
        composerState.showFilePicker = true
    }

    /// La caméra ou le plateau s'ouvrent après la transition qui pose la conversation : une couverture
    /// présentée pendant la poussée ne monterait pas.
    private func openRequestedDoor() async {
        guard door?.conversationId == conversationId,
              await cancellableSleep(for: .milliseconds(450)),
              let opened = routerCommands.consumePendingComposerDoor(for: conversationId) else { return }
        composerState.open(opened)
    }
}

/// La palette de stickers (#4823). La feuille se FERME au choix : dans une
/// conversation un sticker est un message à part entière, pas une décoration
/// qu'on empile sur une scène. **Elle est celle de tout le produit** (#9189) :
/// `MeeshyStickerSheet` porte les injecteurs et les détentes, une fois ; la
/// conversation ne dit que sa destination — ENVOYER — et que ses gabarits
/// partent contournés de blanc, comme Mee (#9060).
struct ConversationComposerStickerSheet: ViewModifier {
    @Binding var composerState: ConversationComposerState
    let accentColor: String
    /// Ce que le catalogue de la feuille lit de la conversation (#22810). Posé ICI, autour du composer entier :
    /// la feuille de la barre du haut et l'onglet Stickers du tiroir le reçoivent tous deux.
    var catalogue: StickerCatalogueContext? = nil
    /// La conversation reçoit un sticker PAR SA RÉFÉRENCE (#23147) : `ConversationStickerDestination.receivesReferences`.
    var receivesReferences = false
    let onChoice: (StickerSheetChoice) -> Void

    func body(content: Content) -> some View {
        content.sheet(isPresented: $composerState.showStickerPicker) {
            MeeshyStickerSheet(destination: ConversationStickerDestination.make(receivesReferences: receivesReferences) { choice in
                composerState.showStickerPicker = false
                onChoice(choice)
            }, accentColor: accentColor)
        }
        .environment(\.stickerCatalogueContext, catalogue)
    }
}

/// Les plein écrans d'édition de pièces jointes en attente — le groupe le plus
/// dense en types de closures distincts (un par éditeur média).
struct ConversationComposerEditingCovers: ViewModifier {
    @Binding var composerState: ConversationComposerState
    @Binding var scrollState: ConversationScrollState
    let accentColor: String
    let onRetouched: ([ComposerRetouchedPiece]) -> Void
    let onSceneMedia: (ComposerReturnedMedia) -> Void
    let onRemovePiece: (String) -> Void

    func body(content: Content) -> some View {
        content
            .conversationCover(item: $scrollState.pieceToRetouch) { piece in
                ConversationPieceRetouch(piece: piece, onDone: { media in
                    scrollState.pieceToRetouch = nil
                    onRetouched([ComposerRetouchedPiece(attachmentId: piece.attachmentId, media: media)])
                }, onRemove: {
                    scrollState.pieceToRetouch = nil
                    onRemovePiece(piece.attachmentId)
                }, onCancel: { scrollState.pieceToRetouch = nil })
            }
            .conversationCover(isPresented: Binding(
                get: { scrollState.recentImageToEdit != nil },
                set: { if !$0 { scrollState.recentImageToEdit = nil } }
            )) {
                if let image = scrollState.recentImageToEdit {
                    ConversationPieceRetouch(source: .image(image), onDone: { media in
                        scrollState.recentImageToEdit = nil
                        onSceneMedia(media)
                    }, onRemove: { scrollState.recentImageToEdit = nil },
                       onCancel: { scrollState.recentImageToEdit = nil })
                }
            }
            .conversationCover(isPresented: Binding(
                get: { scrollState.recentVideoToEdit != nil },
                set: { if !$0 { scrollState.recentVideoToEdit = nil } }
            )) {
                if let url = scrollState.recentVideoToEdit {
                    ConversationPieceRetouch(source: .video(url), onDone: { media in
                        scrollState.recentVideoToEdit = nil
                        onSceneMedia(media)
                    }, onRemove: { scrollState.recentVideoToEdit = nil },
                       onCancel: { scrollState.recentVideoToEdit = nil })
                }
            }
            .conversationCover(item: $scrollState.audioToEdit) { target in
                audioEditor(for: target)
            }
    }

    private func audioEditor(for target: PendingAudioEdit) -> some View {
        MeeshyAudioEditorView(url: target.url, accentColor: accentColor, onConfirm: { acceptedURL, _, trimStart, trimEnd in
            let durationMs = Int((trimEnd - trimStart) * 1000)
            let staleURL = composerState.applyEditedAudio(
                attachmentId: target.id, editedURL: acceptedURL, durationMs: durationMs
            )
            if let staleURL {
                try? FileManager.default.removeItem(at: staleURL)
            }
            scrollState.audioToEdit = nil
        }, onCancel: {
            scrollState.audioToEdit = nil
        })
    }
}

/// La cible d'une vignette citée dans le bandeau de réponse : un média sans
/// adresse n'ouvre rien.
enum ComposerQuotedMediaTarget {
    static func preview(thumbUrl: String?, type: String) -> PreviewMedia? {
        guard let thumbUrl, !thumbUrl.isEmpty,
              let url = MeeshyConfig.resolveMediaURL(thumbUrl) else { return nil }
        return PreviewMedia(url: url, type: type)
    }

    /// La cible d'une vidéo ou d'un son cité : le FICHIER, pas sa vignette
    /// (#9890). Rien d'honnête à jouer — protégé, story, sans adresse — n'ouvre
    /// rien.
    static func playback(reply: ReplyReference) -> PreviewMedia? {
        guard let attachment = reply.quotedPlayableAttachment,
              let url = MeeshyConfig.resolveMediaURL(attachment.fileUrl) else { return nil }
        return PreviewMedia(
            url: url,
            type: reply.quotedMediaKind == .audio ? "audio" : "video",
            attachment: attachment,
            reportsConsumption: reply.quotedPlaybackReportsConsumption
        )
    }
}

/// La vignette citée est un BOUTON (A11Y-11) : un `onTapGesture` n'est ni
/// annoncé, ni activable par VoiceOver ou le clavier. Le libellé est celui de
/// la bulle (`bubble.reply.open_media`).
struct ComposerQuotedMediaButton<Face: View>: View {
    let target: PreviewMedia?
    let onOpen: (PreviewMedia) -> Void
    @ViewBuilder let label: () -> Face

    var body: some View {
        Button {
            guard let target else { return }
            onOpen(target)
        } label: {
            label()
        }
        .buttonStyle(.plain)
        .accessibilityLabel(String(localized: "bubble.reply.open_media", defaultValue: "Ouvrir le média cité", bundle: .main))
    }
}
