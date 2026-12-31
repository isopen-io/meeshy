import SwiftUI
import PhotosUI
import UniformTypeIdentifiers
import MeeshySDK
import MeeshyUI

/// LA BARRE D'ÉCRITURE HORS DE LA CONVERSATION (#21921, #26050) : `UniversalComposerBar` et ses sélecteurs, sur le modèle
/// `ProfileQuickComposerModel`. La fiche d'un membre et l'écran d'un Bring la posent ; aucun composer n'est écrit ici.
struct QuickComposerBar: View {
    @ObservedObject var model: ProfileQuickComposerModel
    let accentHex: String
    let placeholder: String
    let seed: ComposerAddPanelSeed
    let host: ComposerBarHost
    /// La personne écrit, ou choisit une pièce : l'hôte lui laisse la place.
    var onWriting: (Bool) -> Void = { _ in }
    /// Ce que devient un sticker choisi ; `nil` : la barre n'en propose pas.
    var onSticker: ((PendingSticker) -> Void)?
    let onSend: (String) -> Void

    @State private var importsFiles = false
    @State private var picksPhotos = false
    @State private var photoItems: [PhotosPickerItem] = []
    @State private var emojiToInject = ""
    @State private var isFocused = false
    @State private var showsPanel = false
    /// La barre ne lit son hôte qu'à un changement : un brouillon déjà là lui est remis une fois posée.
    @State private var isPlaced = false

    var body: some View {
        bar
            .onAppear { isPlaced = true }
            .fileImporter(isPresented: $importsFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
                guard case .success(let urls) = result else { return }
                prepare(urls.map(ProfileQuickChoice.file))
            }
            // Ce que la graine accepte, le sélecteur le montre (#23054) : photos ET vidéos. `.shared()` donne à chaque
            // élément l'identifiant de son média : sa vignette paraît au choix (#26812).
            .photosPicker(isPresented: $picksPhotos, selection: $photoItems,
                          matching: .accepting(seed.libraryKinds), preferredItemEncoding: .current, photoLibrary: .shared())
            .adaptiveOnChange(of: photoItems) { _, items in
                guard !items.isEmpty else { return }
                photoItems = []
                prepare(items.map(ProfileQuickChoice.libraryItem))
            }
            .adaptiveOnChange(of: isFocused || showsPanel) { _, writing in onWriting(writing) }
            .modifier(KernelPendingPiecesHost())
    }

    /// Un sticker ne part qu'en clair : une conversation chiffrée n'en propose pas ici.
    private var stickerDestination: StickerSheetDestination? {
        guard model.offersAttachments, let onSticker else { return nil }
        return StickerSheetDestination(diesCut: true, onChoice: { choice in
            ConversationStickerPayload.deliver(choice, isEndToEnd: false, to: onSticker)
        })
    }

    private var bar: some View {
        UniversalComposerBar(
            style: .light,
            onIngest: { model.ingest($0) },
            placeholder: placeholder,
            accentColor: accentHex,
            secondaryColor: DynamicColorGenerator.hueShiftedHex(accentHex, degrees: 30),
            maxLength: model.maxLength,
            showVoice: false,
            showLocation: false,
            showAttachment: model.offersAttachments,
            forceHideAttachment: !model.offersAttachments,
            onFocusChange: { isFocused = $0 },
            onSendMessage: { text, _, _ in onSend(text) },
            textBinding: Binding(get: { isPlaced ? model.text : "" }, set: { model.text = $0 }),
            onTextChange: { model.text = $0 },
            // Les quatre relais d'enregistrement sont obligatoires par signature (#4560) ; `showVoice: false` : aucune
            // prise ne peut démarrer, ils ne sont jamais atteints.
            onStartRecording: {},
            onStopRecordingToAttachment: {},
            onSendRecording: {},
            onCancelRecording: {},
            externalIsRecording: false,
            externalRecordingDuration: 0,
            addPanelSeed: seed,
            externalHasContent: !model.slots.isEmpty,
            onPhotoLibrary: model.offersAttachments ? { picksPhotos = true } : nil,
            onFilePicker: model.offersAttachments && seed.offer.file ? { importsFiles = true } : nil,
            onAttachmentsVisibilityChange: { showsPanel = $0 },
            stickerDrawer: stickerDestination,
            // La Galerie montre ses médias sur place, comme sous la barre d'une conversation (#23056).
            onRecentMediaSelected: model.offersAttachments ? { prepare([.recent($0)]) } : nil,
            injectedEmoji: $emojiToInject,
            hideEphemeral: true,
            hideBlur: true,
            hideViewOnce: true,
            hideEffects: true,
            externalAttachments: model.slots.map(\.composerAttachment),
            onRemoveExternalAttachment: { model.remove(id: $0) }
        ).modifier(ComposerBarHostDeclaration(host: host))
    }

    private func prepare(_ choices: [ProfileQuickChoice]) {
        guard !choices.isEmpty else { return }
        Task { await model.prepare(choices) }
    }
}

// MARK: - Ce qui se choisit

extension ProfileQuickChoice {
    static func file(_ url: URL) -> ProfileQuickChoice {
        let mimeType = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? ""
        return ProfileQuickChoice(type: ComposerAttachmentType(mimeType: mimeType), name: url.lastPathComponent,
                                  read: { await ProfileQuickPieceImport.copied(url) })
    }

    /// Une vidéo entre par son FICHIER (`PickedMedia`, #9870), une photo par ses octets.
    static func libraryItem(_ item: PhotosPickerItem) -> ProfileQuickChoice {
        let isVideo = item.supportedContentTypes.contains { $0.conforms(to: .movie) }
        let type = item.supportedContentTypes.first ?? .jpeg
        return ProfileQuickChoice(
            type: isVideo ? .video : .image, name: MediaKindLabel.name(isVideo ? .video : .photo),
            preview: { await ComposerSceneIntakePreview.tile(of: item) },
            read: { received in
                guard isVideo else {
                    guard let data = try? await PickedMedia.loadImageData(item, received: received) else { return nil }
                    return await ProfileQuickPieceImport.written(data, type: type)
                }
                guard let staged = try? await PickedMedia.loadVideoFile(item, received: received) else { return nil }
                return await ProfileQuickPieceImport.moved(staged)
            })
    }

    /// Un média de la Galerie du panneau : une photo par ses octets JPEG, une vidéo par son fichier (#23056).
    static func recent(_ pick: RecentMediaPick) -> ProfileQuickChoice {
        switch pick {
        case .image(let image):
            ProfileQuickChoice(type: .image, name: MediaKindLabel.name(.photo),
                               preview: { await ComposerSceneIntakePreview.tile(of: image) },
                               read: { await ProfileQuickPieceImport.encoded(image) })
        case .video(let url):
            ProfileQuickChoice(type: .video, name: MediaKindLabel.name(.video),
                               read: { await ProfileQuickPieceImport.moved(url) })
        }
    }
}

// MARK: - Les pièces choisies

extension ProfileQuickSlot {
    /// La pièce telle que la barre la montre : son identifiant reste le sien, pour ne rien redessiner à chaque rendu.
    var composerAttachment: ComposerAttachment {
        ComposerAttachment(id: id, type: type, name: name, url: piece?.fileURL, size: piece?.bytes, preview: preview,
                           preparation: piece == nil ? ComposerPiecePreparation(fraction: received) : nil)
    }
}

extension ProfileQuickPiece {
    /// Une photo et une vidéo se reconnaissent à leur vignette : leur nom de fichier n'apprend rien.
    var shownName: String {
        switch composerType {
        case .image: MediaKindLabel.name(.photo)
        case .video: MediaKindLabel.name(.video)
        default: name
        }
    }

    var composerType: ComposerAttachmentType { ComposerAttachmentType(mimeType: mimeType) }
}

private extension ComposerAttachmentType {
    init(mimeType: String) {
        if mimeType.hasPrefix("image/") { self = .image }
        else if mimeType.hasPrefix("video/") { self = .video }
        else { self = .file }
    }
}

/// Une pièce choisie est COPIÉE dans notre conteneur, sous la portée de sécurité de son sélecteur : la file durable la
/// recopie à l'enfilement, et le fichier d'origine peut disparaître entre-temps.
nonisolated enum ProfileQuickPieceImport {
    static func piece(from url: URL) -> ProfileQuickPiece? {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let type = UTType(filenameExtension: url.pathExtension) ?? .data
        guard let copy = copy(url, named: url.lastPathComponent) else { return nil }
        return make(copy, type: type, name: url.lastPathComponent)
    }

    /// Une vidéo de la photothèque est déjà posée dans notre `tmp` (`PickedMedia`) : elle s'y DÉPLACE, sans seconde
    /// copie d'un film de plusieurs centaines de Mo. Un déplacement raté ne laisse rien derrière lui.
    static func piece(staged url: URL) -> ProfileQuickPiece? {
        let target = folder().appendingPathComponent(url.lastPathComponent)
        guard (try? FileManager.default.moveItem(at: url, to: target)) != nil else {
            try? FileManager.default.removeItem(at: url)
            return nil
        }
        return make(target, type: UTType(filenameExtension: target.pathExtension) ?? .movie, name: "video.\(target.pathExtension)")
    }

    static func piece(data: Data, type: UTType) -> ProfileQuickPiece? {
        let fileExtension = type.preferredFilenameExtension ?? "jpg"
        let destination = folder().appendingPathComponent("\(UUID().uuidString).\(fileExtension)")
        guard (try? data.write(to: destination, options: .atomic)) != nil else { return nil }
        return make(destination, type: type, name: "photo.\(fileExtension)")
    }

    // Les mêmes, hors du fil principal.
    @concurrent static func copied(_ url: URL) async -> ProfileQuickPiece? { piece(from: url) }
    @concurrent static func moved(_ staged: URL) async -> ProfileQuickPiece? { ProfileQuickPieceImport.piece(staged: staged) }
    @concurrent static func written(_ data: Data, type: UTType) async -> ProfileQuickPiece? { piece(data: data, type: type) }
    @concurrent static func encoded(_ image: UIImage) async -> ProfileQuickPiece? {
        image.jpegData(compressionQuality: 0.9).flatMap { piece(data: $0, type: .jpeg) }
    }

    private static func make(_ url: URL, type: UTType, name: String) -> ProfileQuickPiece {
        let bytes = (try? FileManager.default.attributesOfItem(atPath: url.path))?[.size] as? NSNumber
        return ProfileQuickPiece(id: UUID().uuidString, fileURL: url,
                                 mimeType: type.preferredMIMEType ?? "application/octet-stream",
                                 bytes: bytes?.intValue ?? 0, name: name)
    }

    private static func copy(_ url: URL, named name: String) -> URL? {
        let destination = folder().appendingPathComponent(UUID().uuidString, isDirectory: true)
        try? FileManager.default.createDirectory(at: destination, withIntermediateDirectories: true)
        let target = destination.appendingPathComponent(name)
        return (try? FileManager.default.copyItem(at: url, to: target)) != nil ? target : nil
    }

    private static func folder() -> URL {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("profile-compose", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }
}

// MARK: - Le sélecteur lit la graine

extension PHPickerFilter {
    /// Le filtre de la photothèque, lu des genres visuels d'une graine (#23054) : la graine dit ce que l'hôte accepte,
    /// le sélecteur n'en montre ni plus ni moins.
    static func accepting(_ kinds: Set<ComposerAddPanelSeed.Kind>) -> PHPickerFilter {
        .any(of: (kinds.contains(.photo) ? [PHPickerFilter.images] : []) + (kinds.contains(.video) ? [.videos] : []))
    }
}
