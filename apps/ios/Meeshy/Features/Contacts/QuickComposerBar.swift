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
    @State private var inlineLibrary = ComposerInlineLibrary()
    @State private var emojiToInject = ""
    @State private var isFocused = false
    @State private var showsPanel = false
    /// La barre ne lit son hôte qu'à un changement : un brouillon déjà là lui est remis une fois posée.
    @State private var isPlaced = false

    var body: some View {
        bar
            .environment(\.composerInlineLibrary, model.offersAttachments ? inlineLibrary.serving(
                limit: nil, matching: .accepting(seed.libraryKinds)) { items in Task { await importPhotos(items) } } : nil)
            .onAppear { isPlaced = true }
            .fileImporter(isPresented: $importsFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
                guard case .success(let urls) = result else { return }
                urls.compactMap(ProfileQuickPieceImport.piece(from:)).forEach(model.add)
            }
            // Ce que la graine accepte, le sélecteur le montre (#23054) : photos ET vidéos.
            .photosPicker(isPresented: $picksPhotos, selection: $photoItems,
                          matching: .accepting(seed.libraryKinds), preferredItemEncoding: .current)
            .adaptiveOnChange(of: photoItems) { _, items in
                guard !items.isEmpty else { return }
                photoItems = []
                Task { await importPhotos(items) }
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
            externalHasContent: !model.pieces.isEmpty,
            onPhotoLibrary: model.offersAttachments ? { picksPhotos = true } : nil,
            onFilePicker: model.offersAttachments && seed.offer.file ? { importsFiles = true } : nil,
            onAttachmentsVisibilityChange: { showsPanel = $0 },
            stickerDrawer: stickerDestination,
            // La Galerie montre ses médias sur place, comme sous la barre d'une conversation (#23056).
            onRecentMediaSelected: model.offersAttachments ? { importRecent($0) } : nil,
            injectedEmoji: $emojiToInject,
            hideEphemeral: true,
            hideBlur: true,
            hideViewOnce: true,
            hideEffects: true,
            externalAttachments: model.pieces.map(\.composerAttachment),
            onRemoveExternalAttachment: { model.remove(id: $0) }
        ).modifier(ComposerBarHostDeclaration(host: host))
    }

    /// Un média de la Galerie du panneau : une photo par ses octets JPEG, une vidéo par son fichier (#23056).
    private func importRecent(_ pick: RecentMediaPick) {
        switch pick {
        case .image(let image):
            guard let data = image.jpegData(compressionQuality: 0.9),
                  let piece = ProfileQuickPieceImport.piece(data: data, type: .jpeg) else { return }
            model.add(piece)
        case .video(let url):
            if let piece = ProfileQuickPieceImport.piece(staged: url) { model.add(piece) }
        }
    }

    /// Une vidéo entre par son FICHIER (`PickedMedia`, #9870), une photo par ses octets.
    private func importPhotos(_ items: [PhotosPickerItem]) async {
        for item in items {
            if item.supportedContentTypes.contains(where: { $0.conforms(to: .movie) }) {
                guard let staged = try? await PickedMedia.loadVideoFile(item) else { continue }
                if let piece = ProfileQuickPieceImport.piece(staged: staged) { model.add(piece) }
                continue
            }
            guard let data = try? await PickedMedia.loadImageData(item) else { continue }
            let type = item.supportedContentTypes.first ?? .jpeg
            if let piece = ProfileQuickPieceImport.piece(data: data, type: type) { model.add(piece) }
        }
    }
}

// MARK: - Les pièces choisies

extension ProfileQuickPiece {
    /// La pièce telle que la barre la compte : son identifiant reste le sien, pour ne rien redessiner à chaque rendu.
    var composerAttachment: ComposerAttachment {
        ComposerAttachment(id: id, type: composerType, name: shownName, url: fileURL, size: bytes)
    }

    /// Une photo et une vidéo se reconnaissent à leur vignette : leur nom de fichier n'apprend rien.
    private var shownName: String {
        switch composerType {
        case .image: MediaKindLabel.name(.photo)
        case .video: MediaKindLabel.name(.video)
        default: name
        }
    }

    private var composerType: ComposerAttachmentType {
        if mimeType.hasPrefix("image/") { return .image }
        if mimeType.hasPrefix("video/") { return .video }
        return .file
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
