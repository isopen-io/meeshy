import Foundation
import ImageIO
import MeeshySDK
import MeeshyUI

/// Un message FIGÉ, ou le lien d'une publication ou d'une communauté (#26059), prêt à entrer au Kernel (#26055), et ce que la feuille en dit. Un
/// nouvel essai renvoie CE brouillon.
struct KernelKeptParcel {
    enum Subject {
        case message, publication, community

        /// La puce du Kernel où il se range.
        var folder: KernelKeptShelf.Folder {
            switch self {
            case .message: .conversations
            case .publication: .publications
            case .community: .communities
            }
        }
    }

    enum Shape: Equatable {
        case text
        case photo
        case video
        case voice
        case file
        case several(Int)
    }

    let draft: KernelKeptDraft
    /// Le message, la publication ou la communauté d'origine : refaire le geste sur lui reprend un brouillon dont on ignore le sort.
    let messageId: String
    let author: String
    let excerpt: String?
    let messageType: String
    let shape: Shape
    let thumbnail: Data?
    /// Les dossiers où ces fichiers iraient seuls : s'ils ont leur propre code, la feuille dit lequel ouvre le message.
    let categories: Set<KernelCategory>
    /// Le portillon relu sur l'état LOCAL juste avant la validation.
    let recheck: @MainActor () async -> KernelKeptRefusal?
    /// De quoi montrer le message avant de le garder ; `nil` : aucun aperçu.
    var reading: KernelKeptReading?
    var subject = Subject.message
    /// Quand il a été envoyé ou publié : pour la feuille, jamais scellé.
    var date: Date?

    static func shape(of categories: [KernelCategory]) -> Shape {
        guard let first = categories.first else { return .text }
        guard categories.count == 1 else { return .several(categories.count) }
        switch first {
        case .image: return .photo
        case .video: return .video
        case .audio: return .voice
        case .document: return .file
        }
    }
}

/// Le message figé et ses copies privées, lus sur l'appareil : l'aperçu n'attend aucun réseau et n'écrit rien.
struct KernelKeptReading {
    /// Au-delà, un fichier ne se charge pas en mémoire pour un aperçu.
    static let ceiling = 256 << 20

    let message: KernelKeptMessage
    /// Un fichier par pièce du message, dans le même ordre.
    let files: [any KernelPlainSource]

    private func file(at rank: Int) -> (any KernelPlainSource)? { files.indices.contains(rank) ? files[rank] : nil }

    /// La taille du vrai fichier ; `nil` : inconnue.
    func size(at rank: Int) -> Int? { file(at: rank)?.size }

    /// Pourquoi cette pièce ne se montre pas ; `nil` : elle se montre.
    func reasonHidden(at rank: Int) -> String? {
        (size(at: rank) ?? 0) > Self.ceiling ? KernelKeepCopy.previewTooLarge : nil
    }

    func bytes(at rank: Int) async throws -> Data {
        guard let file = file(at: rank), file.size <= Self.ceiling else {
            throw KernelCrypto.Failure.malformed
        }
        return try await Self.whole(file)
    }

    @concurrent nonisolated private static func whole(_ file: any KernelPlainSource) async throws -> Data {
        try file.read(offset: 0, length: file.size)
    }
}

/// Un fichier du brouillon, à LUI : une copie privée (clonée par le système quand il le peut), ouverte puis aussitôt
/// retirée du dossier. L'original peut changer ou disparaître, et rien ne reste sur le disque une fois le brouillon parti.
/// Lu par fenêtres, jamais projeté : un téléphone verrouillé rend une erreur, pas un plantage.
nonisolated final class KernelKeptFile: KernelPlainSource {
    static let folder = FileManager.default.temporaryDirectory.appendingPathComponent("kernel-kept", isDirectory: true)
    private static let launch = UUID().uuidString

    let size: Int
    private let descriptor: Int32

    init(copying source: URL, in folder: URL = folder) throws {
        let files = FileManager.default
        let copy = try Self.home(in: folder).appendingPathComponent(UUID().uuidString)
        defer { try? files.removeItem(at: copy) }
        try files.copyItem(at: source.resolvingSymlinksInPath(), to: copy)
        try files.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: copy.path)
        let opened = open(copy.path, O_RDONLY | O_CLOEXEC)
        guard opened >= 0 else { throw KernelCrypto.Failure.malformed }
        var facts = stat()
        guard fstat(opened, &facts) == 0, facts.st_size > 0 else {
            close(opened)
            throw KernelCrypto.Failure.malformed
        }
        descriptor = opened
        size = Int(facts.st_size)
    }

    deinit { close(descriptor) }

    func read(offset: Int, length: Int) throws -> Data {
        guard offset >= 0, length >= 0, offset + length <= size else { throw KernelCrypto.Failure.malformed }
        var window = Data(count: length)
        var done = 0
        while done < length {
            let count = window.withUnsafeMutableBytes { bytes in
                pread(descriptor, bytes.baseAddress.map { $0 + done }, length - done, off_t(offset + done))
            }
            guard count > 0 else { throw KernelCrypto.Failure.malformed }
            done += count
        }
        return window
    }

    /// Le dossier de CE lancement : illisible tant que l'appareil est verrouillé, jamais sauvegardé.
    static func home(in folder: URL = folder) throws -> URL {
        var home = folder.appendingPathComponent(launch, isDirectory: true)
        try FileManager.default.createDirectory(at: home, withIntermediateDirectories: true,
                                                attributes: [.protectionKey: FileProtectionType.complete])
        var excluded = URLResourceValues()
        excluded.isExcludedFromBackup = true
        try home.setResourceValues(excluded)
        return home
    }

    /// Au lancement : ce qu'un arrêt brutal a pu laisser entre la copie et son retrait.
    static func sweep(in folder: URL = folder) {
        let files = FileManager.default
        for left in (try? files.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? [] where left.lastPathComponent != launch {
            try? files.removeItem(at: left)
        }
    }
}

/// **La copie en clair d'une pièce sortie du Kernel pour partir** (#26581), sa retouche et son affiche : dans un dossier à
/// elles, que le lancement suivant vide sans attendre. Ainsi l'arrêt de l'app n'en laisse aucune sur l'appareil.
nonisolated enum KernelExitFile {
    static let folder = FileManager.default.temporaryDirectory.appendingPathComponent("kernel-exits", isDirectory: true)

    static func home() throws -> URL { try KernelKeptFile.home(in: folder) }

    static func holds(_ url: URL) -> Bool {
        url.isFileURL && url.standardizedFileURL.path.hasPrefix(folder.standardizedFileURL.path + "/")
    }

    /// La bulle s'en va : ses copies venues du Kernel aussi, que son envoi soit encore tenu ou non.
    static func erase(of attachments: [MeeshyMessageAttachment]) {
        attachments.flatMap { [$0.fileUrl, $0.thumbnailUrl].compactMap { $0 } }.compactMap { MeeshyConfig.resolveMediaURL($0) }
            .filter { holds($0) }.forEach { try? FileManager.default.removeItem(at: $0) }
    }
}

enum KernelKeptPreparation {
    case ready(KernelKeptParcel)
    case refused(String)
    /// Rien n'est lu, donc rien n'est gardé : relire peut suffire.
    case unread(String)
}

/// Fige un message puis lit ses fichiers (#26055) : tous, ou aucun. Un fichier déjà sur l'appareil ne se retélécharge pas.
@MainActor
enum KernelKeptPreparer {
    static func prepare(_ source: KernelKeptSource, resolver: any MediaSaveSourceResolving,
                        isOnDevice: (String) -> Bool = KernelKeptPreparer.isOnDevice,
                        recheck: @escaping @MainActor () async -> KernelKeptRefusal?) async -> KernelKeptPreparation {
        if let refusal = await recheck() { return .refused(KernelKeptCopy.refusal(refusal)) }
        var source = source
        if source.lacksPoll {
            guard let poll = await source.readPoll(), !poll.results.options.isEmpty else { return .unread(PollCardCopy.unavailable) }
            source.poll = poll
        }
        var (message, requests) = KernelKeptComposer.compose(source, isOnDevice: isOnDevice)
        var files: [any KernelPlainSource] = []
        for (rank, wanted) in requests.enumerated() {
            guard let read = await read(wanted.request, resolver: resolver, previews: message.pieces[rank].role == KernelKeptPiece.original) else {
                return .refused(MediaSaveError.sourceUnavailable.errorDescription ?? "")
            }
            files.append(read.file)
            message.pieces[rank].preview = read.preview
        }
        switch KernelKeptDraft.compose(message, files: files, account: source.account, addedAt: source.keptAt) {
        case .tooLarge: return .refused(KernelKeptCopy.tooLarge)
        case .invalid: return .refused(KernelVaultModel.message(for: KernelCrypto.Failure.malformed))
        case .ready(let draft):
            let originals = zip(message.pieces, requests).filter { $0.0.role == KernelKeptPiece.original }.map(\.1.category)
            return .ready(KernelKeptParcel(
                draft: draft, messageId: source.message.id, author: message.author.displayName,
                excerpt: message.text?.served(preferredLanguages: source.preferredLanguages), messageType: message.messageType,
                shape: KernelKeptParcel.shape(of: originals), thumbnail: message.pieces.lazy.compactMap(\.preview).first,
                categories: Set(originals), recheck: recheck, reading: KernelKeptReading(message: message, files: files),
                date: source.message.createdAt))
        }
    }

    nonisolated static func isOnDevice(_ address: String) -> Bool {
        guard let resolved = MeeshyConfig.resolveMediaURL(address) else { return false }
        return CacheCoordinator.audioLocalFileURL(for: resolved.absoluteString) != nil
    }

    private static func read(_ request: MediaSaveRequest, resolver: any MediaSaveSourceResolving,
                             previews: Bool) async -> (file: KernelKeptFile, preview: Data?)? {
        guard let source = try? await resolver.resolveLocalFile(for: request) else { return nil }
        defer { AttachmentMediaSaveResolver.discardOwnedTemporary(source) }
        guard let file = await copied(source) else { return nil }
        return (file, previews ? await preview(of: file, mimeType: request.mimeType ?? "") : nil)
    }

    @concurrent nonisolated private static func copied(_ source: URL) async -> KernelKeptFile? {
        try? KernelKeptFile(copying: source)
    }

    /// Au-delà de 64 Mo le symbole suffit : ces octets ne se chargent pas pour une vignette.
    @concurrent nonisolated private static func preview(of file: KernelKeptFile, mimeType: String) async -> Data? {
        guard file.size <= 64 << 20, let data = try? file.read(offset: 0, length: file.size) else { return nil }
        return await KernelThumbnail.make(from: data, mimeType: mimeType, existing: nil)
    }

    /// Le portrait de l'auteur, 96 px au plus, tiré du cache d'images : jamais téléchargé pour la copie.
    @concurrent nonisolated static func portrait(_ address: String?) async -> Data? {
        guard let address, let key = MeeshyConfig.resolveMediaURL(address)?.absoluteString,
              let file = CacheCoordinator.imageLocalFileURL(for: key), let data = try? Data(contentsOf: file),
              let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
              let image = ImageDownsampler.thumbnail(source: source, maxPixelSize: 96, decodeImmediately: true) else { return nil }
        return KernelThumbnail.jpeg(image)
    }
}

/// Ce que le fil ouvert sait du message visé.
extension KernelKeptSource {
    @MainActor
    static func reading(_ message: Message, in viewModel: ConversationViewModel) -> KernelKeptSource {
        let conversation = viewModel.currentConversation
        let quoted = message.replyTo.flatMap { reply in viewModel.messageIndex(for: reply.messageId).map { viewModel.messages[$0] } }
        let pieces = Set(message.attachments.map(\.id))
        let me = viewModel.authManager.currentUser
        let polls = ConversationPollStores.shared.store(for: message.conversationId)
        let name = message.isMe ? (me?.displayName ?? me?.username ?? message.senderName) : (message.senderName ?? message.senderUsername)
        return KernelKeptSource(
            account: me?.id ?? "", message: message, messageType: KernelKeptThread(viewModel: viewModel).record(of: message.id)?.messageType ?? message.messageType.rawValue,
            translations: UnencryptedMessageGate.translations(of: message, in: viewModel),
            transcriptions: viewModel.messageTranscriptionsByAttachment.filter { pieces.contains($0.key) },
            audios: UnencryptedMessageGate.translatedAudios(of: message, in: viewModel),
            preferredLanguages: viewModel.preferredLanguages, quoted: quoted,
            poll: polls.polls[message.id], readPoll: { await polls.read(message.id) },
            authorName: name.flatMap { $0.isEmpty ? nil : $0 } ?? KernelKeptCopy.unknownAuthor,
            conversationTitle: conversation?.displayName, conversationType: conversation?.type.rawValue,
            wasE2EE: conversation?.encryptionMode == "e2ee")
    }
}

/// Un message du fil ouvert peut-il entrer au Kernel ? Lu dans l'état LOCAL seulement.
@MainActor
struct KernelKeptThread {
    let viewModel: ConversationViewModel

    /// La fiche locale d'un message affiché, par son identifiant servi ou local.
    func record(of messageId: String) -> MessageRecord? {
        let store = viewModel.messageStore
        return store.message(for: messageId) ?? store.messages.first { $0.serverId == messageId }
    }

    /// Pourquoi ce message ne se garde pas ; `nil` : il se garde.
    func refusal(of messageId: String, now: Date = Date()) -> KernelKeptRefusal? {
        guard let index = viewModel.messageIndex(for: messageId) else { return .gone }
        return KernelKeptGate.refusal(.reading(record(of: messageId), message: viewModel.messages[index], hasAccess: hasAccess, now: now))
    }

    /// L'entrée du menu : offerte aussi pour un type que cette version ne connaît pas, dont le refus dit quoi faire.
    func offers(_ message: Message, now: Date = Date()) -> Bool {
        let refusal = refusal(of: message.id, now: now)
        return refusal == nil || refusal == .unknownType
    }

    /// Juste avant la validation : la fenêtre du fil a pu glisser pendant l'envoi, la base de l'appareil tranche alors.
    func refusalBeforeCommit(of message: Message, now: Date = Date()) async -> KernelKeptRefusal? {
        guard viewModel.messageIndex(for: message.id) == nil else { return refusal(of: message.id, now: now) }
        guard let record = await Self.storedRecord(of: message, in: viewModel.messagePersistence) else { return .gone }
        let stored = record.toMessage(currentUserId: viewModel.authManager.currentUser?.id ?? "")
        return KernelKeptGate.refusal(.reading(record, message: stored, hasAccess: hasAccess, now: now))
    }

    private var hasAccess: Bool { !viewModel.accessRevoked && viewModel.socketHandler?.membershipEnded != true }

    @concurrent nonisolated private static func storedRecord(of message: Message, in persistence: MessagePersistenceActor) async -> MessageRecord? {
        let around = (message.createdAt.addingTimeInterval(-1), message.createdAt.addingTimeInterval(1))
        let rows = try? persistence.messages(for: message.conversationId, before: around.1, after: around.0)
        return rows?.first { $0.serverId == message.id || $0.localId == message.id }
    }
}
