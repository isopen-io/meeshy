import SwiftUI
import PhotosUI
import UniformTypeIdentifiers
import MeeshySDK
import MeeshyUI

// MARK: - Écrire et joindre sur la fiche d'un membre (#21921)
//
// **Ce fichier n'écrit AUCUN composer** : il héberge `UniversalComposerBar`, la barre de toute l'app, à la même forme
// qu'ailleurs, sans repli. L'issue d'un envoi se dit dans la pilule du haut (#25932), jamais sous le champ. Ni vocal ni
// lieu (la fiche n'a ni la prise ni la feuille de consentement de la conversation), ni flamme ni effet (le chemin de
// partage ne les porte pas) : un contrôle qui ne ferait rien ne se pose pas (loi 4). Les pièces jointes ne s'offrent
// que vers notre directe ; une demande tient en 300 signes.
//
// La MÊME zone sert les deux faces de la fiche d'un autre : sous les icônes d'appel de la face Actions, et dans « Faire
// connaissance » sur la Vitrine d'un inconnu (#21940). Elle ne porte aucun espace autour d'elle : son hôte le donne.

struct ProfileQuickComposer: View {
    let request: ProfileLiveRequest

    @StateObject private var model: ProfileQuickComposerModel
    @Environment(\.meeshyProfileAccent) private var profileAccent
    @State private var importsFiles = false
    @State private var picksPhotos = false
    @State private var photoItems: [PhotosPickerItem] = []
    @State private var emojiToInject = ""

    init(request: ProfileLiveRequest) {
        self.request = request
        let name = request.displayName
        _model = StateObject(wrappedValue: ProfileQuickComposerModel(userId: request.userId, onOutcome: { notice in
            let text = ProfileQuickComposerCopy.notice(notice, name: name)
            guard notice != .queued else { return FeedbackToastManager.shared.show(text, type: .info) }
            GestureOutcomePill.show(text, succeeded: !notice.isFailure)
        }))
    }

    private var accentHex: String { profileAccent ?? MeeshyColors.indigo400Hex }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            bar
            Text(ProfileQuickComposerCopy.route(model.route, name: request.displayName))
                .font(.footnote)
                .foregroundStyle(.secondary)
                .padding(.horizontal, MeeshySpacing.xs)
        }
        .task { await model.resolveRoute() }
        .fileImporter(isPresented: $importsFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            guard case .success(let urls) = result else { return }
            urls.compactMap(ProfileQuickPieceImport.piece(from:)).forEach(model.add)
        }
        // Ce que la graine accepte, le sélecteur le montre (#23054) : photos ET vidéos.
        .photosPicker(isPresented: $picksPhotos, selection: $photoItems,
                      matching: .accepting(ComposerAddPanelSeed.profileQuick.libraryKinds), preferredItemEncoding: .current)
        .adaptiveOnChange(of: photoItems) { _, items in
            guard !items.isEmpty else { return }
            photoItems = []
            Task { await importPhotos(items) }
        }
        .accessibilityIdentifier("profile.compose")
    }

    private var bar: some View {
        UniversalComposerBar(
            style: .light,
            onIngest: { model.ingest($0) },
            placeholder: ProfileQuickComposerCopy.placeholder,
            accentColor: accentHex,
            secondaryColor: DynamicColorGenerator.hueShiftedHex(accentHex, degrees: 30),
            maxLength: model.maxLength,
            showVoice: false,
            showLocation: false,
            showAttachment: model.offersAttachments,
            forceHideAttachment: !model.offersAttachments,
            onSendMessage: { text, _, _ in Task { await model.send(text: text) } },
            textBinding: $model.text,
            onTextChange: { model.text = $0 },
            // Les quatre relais d'enregistrement sont obligatoires par signature (#4560) ; `showVoice: false` : aucune
            // prise ne peut démarrer, ils ne sont jamais atteints.
            onStartRecording: {},
            onStopRecordingToAttachment: {},
            onSendRecording: {},
            onCancelRecording: {},
            externalIsRecording: false,
            externalRecordingDuration: 0,
            addPanelSeed: .profileQuick,
            externalHasContent: !model.pieces.isEmpty,
            onPhotoLibrary: model.offersAttachments ? { picksPhotos = true } : nil,
            onFilePicker: model.offersAttachments ? { importsFiles = true } : nil,
            // La Galerie montre ses médias sur place, comme sous la barre d'une conversation (#23056).
            onRecentMediaSelected: model.offersAttachments ? { importRecent($0) } : nil,
            injectedEmoji: $emojiToInject,
            hideEphemeral: true,
            hideBlur: true,
            hideViewOnce: true,
            hideEffects: true,
            externalAttachments: model.pieces.map(\.composerAttachment),
            onRemoveExternalAttachment: { model.remove(id: $0) }
        ).modifier(ComposerBarHostDeclaration(host: .profileQuick))
        .accessibilityIdentifier("profile.compose.bar")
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
        ComposerAttachment(id: id, type: composerType, name: name, url: fileURL, size: bytes)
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
        return make(target, type: UTType(filenameExtension: target.pathExtension) ?? .movie, name: target.lastPathComponent)
    }

    static func piece(data: Data, type: UTType) -> ProfileQuickPiece? {
        let name = "\(UUID().uuidString).\(type.preferredFilenameExtension ?? "jpg")"
        let destination = folder().appendingPathComponent(name)
        guard (try? data.write(to: destination, options: .atomic)) != nil else { return nil }
        return make(destination, type: type, name: name)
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

// MARK: - Les mots

extension ProfileQuickNotice {
    var isFailure: Bool {
        if case .failed = self { return true }
        return false
    }
}

enum ProfileQuickComposerCopy {
    static var placeholder: String {
        String(localized: "profile.compose.placeholder", defaultValue: "Écrire un message…", bundle: .main)
    }

    /// Où le message arrivera, dit avant d'écrire : la demande ne surprend personne.
    static func route(_ route: ProfileQuickRoute, name: String) -> String {
        switch route {
        case .request:
            String(localized: "profile.compose.route.request", defaultValue: "Arrivera dans les demandes de \(name)",
                   bundle: .main)
        case .direct, .unknown:
            String(localized: "profile.compose.route.direct", defaultValue: "Arrivera dans votre conversation avec \(name)",
                   bundle: .main)
        }
    }

    static func notice(_ notice: ProfileQuickNotice, name: String) -> String {
        switch notice {
        case .sent:
            String(localized: "profile.compose.notice.sent", defaultValue: "Envoyé à \(name)", bundle: .main)
        case .requested:
            String(localized: "profile.compose.notice.requested",
                   defaultValue: "Demande envoyée : \(name) la verra dans ses demandes", bundle: .main)
        case .queued:
            String(localized: "profile.compose.notice.queued", defaultValue: "En cours d'envoi à \(name)", bundle: .main)
        case .failed(let reason):
            String(localized: "profile.compose.notice.failed", defaultValue: "Pas envoyé : \(reason)", bundle: .main)
        }
    }
}
