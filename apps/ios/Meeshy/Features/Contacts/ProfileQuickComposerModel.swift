import UIKit
import MeeshySDK
import MeeshyUI

// MARK: - Écrire sur place depuis la fiche d'un membre (#21921)
//
// Le message part par le chemin UNIQUE du partage (`ShareDispatching.deliver`) : notre directe, créée à l'envoi si
// besoin, dès Connaissance ; sa boîte de demandes en dessous — la passerelle range ce premier message elle-même. Aucune
// demande d'ami ne part d'ici. Hors ligne, la file durable le rejoue ; vers une directe chiffrée, rien ne part en clair.

/// Où le message arrivera.
nonisolated enum ProfileQuickRoute: Equatable, Sendable {
    /// Le lien n'est pas encore lu : on écrit, mais on ne joint rien.
    case unknown
    /// Au moins Connaissance : notre directe, pièces jointes comprises.
    case direct
    /// En dessous : sa boîte de demandes, texte seul — la passerelle refuse tout média à l'expéditeur d'une demande.
    case request
    /// Une conversation chiffrée, ou dont on ne sait pas encore le régime : texte seul, il part chiffré s'il le faut.
    case sealed
}

/// Ce que la pilule du haut dit après l'envoi (#25932).
nonisolated enum ProfileQuickNotice: Equatable, Sendable {
    case sent
    case requested
    /// Confié à la file durable : il part dès que possible, même après fermeture (toujours le cas d'un fichier).
    case queued
    /// Rien n'est parti ; le texte et les pièces sont rendus.
    case failed(reason: String)
}

/// Une pièce choisie, copiée dans notre conteneur.
nonisolated struct ProfileQuickPiece: Identifiable, Equatable, Sendable {
    let id: String
    let fileURL: URL
    let mimeType: String
    let bytes: Int
    let name: String

    var media: ShareIncomingMedia {
        ShareIncomingMedia(id: id, mimeType: mimeType, bytes: bytes, fileURL: fileURL, originalName: name)
    }

    /// La même pièce, à la place que son choix lui a réservée.
    func placed(at slot: String) -> ProfileQuickPiece {
        ProfileQuickPiece(id: slot, fileURL: fileURL, mimeType: mimeType, bytes: bytes, name: name)
    }
}

/// Un média choisi, avant toute lecture (#26812) : ce qui paraît aussitôt, et comment lire le reste.
struct ProfileQuickChoice {
    let id = UUID().uuidString
    let type: ComposerAttachmentType
    let name: String
    /// La vignette que la source tient déjà ; `nil`, elle paraîtra avec le fichier.
    var preview: @MainActor () async -> UIImage? = { nil }
    let read: @MainActor (_ received: @escaping PickedMedia.Received) async -> ProfileQuickPiece?
}

extension ProfileQuickChoice {
    /// Une source dont la lecture ne se mesure pas : l'anneau tourne.
    init(type: ComposerAttachmentType, name: String, preview: @escaping @MainActor () async -> UIImage? = { nil },
         read: @escaping @MainActor () async -> ProfileQuickPiece?) {
        self.init(type: type, name: name, preview: preview, read: { _ in await read() })
    }
}

/// Une place de la barre : elle paraît au choix, son fichier la remplit quand il est prêt.
struct ProfileQuickSlot: Identifiable, Equatable {
    let id: String
    let type: ComposerAttachmentType
    let name: String
    var preview: UIImage?
    /// `nil` : la pièce se prépare encore.
    var piece: ProfileQuickPiece?
    /// Ce qu'iCloud a déjà remis de la pièce (#26814) ; `nil`, rien ne se mesure.
    var received: Double?
}

extension ProfileQuickSlot {
    init(_ choice: ProfileQuickChoice) {
        self.init(id: choice.id, type: choice.type, name: choice.name)
    }

    init(_ piece: ProfileQuickPiece) {
        self.init(id: piece.id, type: piece.composerType, name: piece.shownName, piece: piece)
    }
}

@MainActor
final class ProfileQuickComposerModel: ObservableObject {
    nonisolated deinit {}

    @Published var text = ""
    /// Les pièces de la barre dans l'ordre du choix, prêtes ou en préparation.
    @Published private(set) var slots: [ProfileQuickSlot] = [] {
        didSet { wakeSends() }
    }
    /// Celles dont le fichier est là.
    var pieces: [ProfileQuickPiece] { slots.compactMap(\.piece) }
    @Published private(set) var route: ProfileQuickRoute = .unknown
    /// La dernière issue ; elle se dit par `onOutcome`, aucune vue ne l'affiche.
    private(set) var notice: ProfileQuickNotice?
    @Published private(set) var isSending = false

    let userId: String
    private let readsRoute: @MainActor (String) async -> ProfileQuickRoute
    private let dispatcher: () -> ShareDelivering
    /// Un envoi à la fois : un double toucher n'envoie qu'un message.
    private let sendsOnce: Bool
    /// L'issue d'un envoi, remise même si la fiche s'est fermée entre-temps (#25932).
    private let onOutcome: @MainActor (ProfileQuickNotice) -> Void
    /// Une pièce qui n'a pas pu être préparée quitte la barre, et son nom se dit.
    private let onUnreadable: @MainActor (String) -> Void
    /// Les envois qui attendent la fin d'une préparation.
    private var waitingSends: [CheckedContinuation<Void, Never>] = []
    private var isAwaitingPieces = false

    convenience init(userId: String,
                     writesARequest: @escaping @MainActor (String) async -> Bool? = { await LiveProfileAcquaintance().writesARequest(to: $0) },
                     dispatcher: @escaping () -> ShareDelivering = { LiveShareDispatcher() },
                     onOutcome: @escaping @MainActor (ProfileQuickNotice) -> Void = { _ in },
                     onUnreadable: @escaping @MainActor (String) -> Void = { ComposerIngestFeedback.showFailure(names: [$0]) }) {
        self.init(userId: userId, readsRoute: { userId in
            switch await writesARequest(userId) {
            case true?: .request
            case false?: .direct
            case nil: .unknown
            }
        }, dispatcher: dispatcher, sendsOnce: false, onOutcome: onOutcome, onUnreadable: onUnreadable)
    }

    init(userId: String,
         readsRoute: @escaping @MainActor (String) async -> ProfileQuickRoute,
         dispatcher: @escaping () -> ShareDelivering,
         sendsOnce: Bool,
         onOutcome: @escaping @MainActor (ProfileQuickNotice) -> Void,
         onUnreadable: @escaping @MainActor (String) -> Void = { ComposerIngestFeedback.showFailure(names: [$0]) }) {
        self.userId = userId
        self.readsRoute = readsRoute
        self.sendsOnce = sendsOnce
        self.dispatcher = dispatcher
        self.onOutcome = onOutcome
        self.onUnreadable = onUnreadable
    }

    /// Une demande tient en 300 signes (planche `Autre-Inconnu`, #19456) ; notre directe n'a pas d'autre borne que
    /// celle de la conversation.
    static let requestLimit = 300

    var offersAttachments: Bool { route == .direct }

    var maxLength: Int? { route == .request ? Self.requestLimit : nil }

    func resolveRoute() async {
        route = await readsRoute(userId)
        if !offersAttachments { slots = [] }
    }

    func add(_ piece: ProfileQuickPiece) {
        guard offersAttachments, !slots.contains(where: { $0.id == piece.id }) else { return }
        slots.append(ProfileQuickSlot(piece))
    }

    /// Chaque média choisi prend sa place AUSSITÔT (#26812) ; les fichiers se lisent ensuite, plusieurs de front.
    func prepare(_ choices: [ProfileQuickChoice]) async {
        guard offersAttachments else { return }
        slots += choices.map(ProfileQuickSlot.init)
        await BoundedParallel.forEach(choices) { await self.fill($0) }
    }

    private func fill(_ choice: ProfileQuickChoice) async {
        guard holds(choice.id) else { return }
        Task {
            guard let image = await choice.preview() else { return }
            update(choice.id) { $0.preview = image }
        }
        guard let piece = await choice.read({ self.advance(choice.id, to: $0) }) else {
            guard holds(choice.id) else { return }
            remove(id: choice.id)
            return onUnreadable(choice.name)
        }
        guard holds(choice.id) else {
            try? FileManager.default.removeItem(at: piece.fileURL)
            return
        }
        update(choice.id) { $0.piece = piece.placed(at: choice.id) }
    }

    /// Une part dite dans le désordre ne fait pas reculer l'anneau.
    private func advance(_ id: String, to received: Double) {
        update(id) { $0.received = max($0.received ?? 0, received) }
    }

    private func holds(_ id: String) -> Bool { slots.contains { $0.id == id } }

    private func update(_ id: String, _ change: (inout ProfileQuickSlot) -> Void) {
        guard let index = slots.firstIndex(where: { $0.id == id }) else { return }
        change(&slots[index])
    }

    /// Ce que la barre a reçu par dépôt ou collage. Chaque fichier est une copie qui nous appartient : vers notre
    /// directe elle devient une pièce, sinon elle est supprimée — une demande ne porte aucun média.
    func ingest(_ ingests: [ComposerIngest]) {
        if let block = CommentComposerIngestion.mergedText(from: ingests) {
            text = text.isEmpty ? block : text + "\n" + block
        }
        CommentComposerIngestion.files(from: ingests).forEach { file in
            guard offersAttachments else {
                try? FileManager.default.removeItem(at: file.url)
                return
            }
            let bytes = (try? FileManager.default.attributesOfItem(atPath: file.url.path))?[.size] as? NSNumber
            add(ProfileQuickPiece(id: UUID().uuidString, fileURL: file.url, mimeType: file.mime,
                                  bytes: bytes?.intValue ?? 0, name: file.name))
        }
    }

    func remove(id: String) {
        slots.removeAll { $0.id == id }
    }

    /// Optimiste : la barre se vide aussitôt ; un refus rend le texte et les pièces, la file hors ligne n'en est pas un.
    /// Une pièce qui se prépare encore garde sa place et son anneau : le message part dès qu'elle est prête (#26812).
    func send(text typed: String) async {
        guard !sendsOnce || !isSending else { return }
        guard !isAwaitingPieces else { return giveBack(typed) }
        let message = String(typed.prefix(maxLength ?? typed.count)).trimmingCharacters(in: .whitespacesAndNewlines)
        let taken = offersAttachments ? Set(slots.map(\.id)) : []
        guard !message.isEmpty || !taken.isEmpty else { return }
        let wasRequest = route == .request
        text = ""
        await piecesReady(taken)
        let sentPieces = pieces.filter { taken.contains($0.id) }
        guard !message.isEmpty || !sentPieces.isEmpty else { return }
        slots.removeAll { taken.contains($0.id) }
        notice = nil
        isSending = true
        let outcome = await dispatcher().deliver(Self.request(message: message, pieces: sentPieces), to: Self.recipient(userId))
        isSending = false
        settle(outcome, message: message, pieces: sentPieces, wasRequest: wasRequest)
    }

    /// Un second envoi pendant l'attente ne part pas en double : ce qui venait d'être écrit revient dans le champ.
    private func giveBack(_ typed: String) {
        if text.isEmpty { text = typed }
    }

    private func piecesReady(_ taken: Set<String>) async {
        isAwaitingPieces = true
        while slots.contains(where: { taken.contains($0.id) && $0.piece == nil }) {
            await withCheckedContinuation { waitingSends.append($0) }
        }
        isAwaitingPieces = false
    }

    private func wakeSends() {
        let woken = waitingSends
        waitingSends = []
        woken.forEach { $0.resume() }
    }

    private func settle(_ outcome: ShareDeliveryOutcome, message: String, pieces sent: [ProfileQuickPiece],
                        wasRequest: Bool) {
        switch outcome {
        case .sent: notice = wasRequest ? .requested : .sent
        case .queued: notice = .queued
        case .failed(let reason):
            if text.isEmpty { text = message }
            slots = sent.map(ProfileQuickSlot.init) + slots.filter { slot in !sent.contains { $0.id == slot.id } }
            notice = .failed(reason: reason)
        }
        if let notice { onOutcome(notice) }
    }

    static func recipient(_ userId: String) -> ShareRecipient {
        ShareRecipient(id: "user:\(userId)", kind: .person, conversationId: nil, userId: userId,
                       title: "", detail: .direct, avatarURL: nil)
    }

    private static func request(message: String, pieces: [ProfileQuickPiece]) -> ShareSendRequest {
        let subject: ShareSubject = pieces.isEmpty
            ? .text(message)
            : .incoming(ShareIncoming(media: pieces.map(\.media), text: message.isEmpty ? nil : message))
        return ShareSendRequest(subject: subject, keptMessageIds: [], caption: "", captionPlacement: nil,
                                grouping: .together, chosenDurationSeconds: nil, copyOnDevice: false)
    }
}
