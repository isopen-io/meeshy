import Foundation
import MeeshySDK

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
}

@MainActor
final class ProfileQuickComposerModel: ObservableObject {
    nonisolated deinit {}

    @Published var text = ""
    @Published private(set) var pieces: [ProfileQuickPiece] = []
    @Published private(set) var route: ProfileQuickRoute = .unknown
    /// La dernière issue ; elle se dit par `onOutcome`, aucune vue ne l'affiche.
    private(set) var notice: ProfileQuickNotice?
    @Published private(set) var isSending = false

    let userId: String
    private let writesARequest: @MainActor (String) async -> Bool?
    private let dispatcher: () -> ShareDispatching
    /// L'issue d'un envoi, remise même si la fiche s'est fermée entre-temps (#25932).
    private let onOutcome: @MainActor (ProfileQuickNotice) -> Void

    init(userId: String,
         writesARequest: @escaping @MainActor (String) async -> Bool? = { await LiveProfileAcquaintance().writesARequest(to: $0) },
         dispatcher: @escaping () -> ShareDispatching = { LiveShareDispatcher() },
         onOutcome: @escaping @MainActor (ProfileQuickNotice) -> Void = { _ in }) {
        self.userId = userId
        self.writesARequest = writesARequest
        self.dispatcher = dispatcher
        self.onOutcome = onOutcome
    }

    /// Une demande tient en 300 signes (planche `Autre-Inconnu`, #19456) ; notre directe n'a pas d'autre borne que
    /// celle de la conversation.
    static let requestLimit = 300

    var offersAttachments: Bool { route == .direct }

    var maxLength: Int? { route == .request ? Self.requestLimit : nil }

    func resolveRoute() async {
        switch await writesARequest(userId) {
        case true?: route = .request
        case false?: route = .direct
        case nil: route = .unknown
        }
        if !offersAttachments { pieces = [] }
    }

    func add(_ piece: ProfileQuickPiece) {
        guard offersAttachments, !pieces.contains(where: { $0.id == piece.id }) else { return }
        pieces.append(piece)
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
        pieces.removeAll { $0.id == id }
    }

    /// Optimiste : la barre se vide aussitôt ; un refus rend le texte et les pièces, la file hors ligne n'en est pas un.
    func send(text typed: String) async {
        let message = String(typed.prefix(maxLength ?? typed.count)).trimmingCharacters(in: .whitespacesAndNewlines)
        let sentPieces = offersAttachments ? pieces : []
        guard !message.isEmpty || !sentPieces.isEmpty else { return }
        let wasRequest = route == .request
        text = ""
        pieces = []
        notice = nil
        isSending = true
        let outcome = await dispatcher().deliver(Self.request(message: message, pieces: sentPieces), to: recipient)
        isSending = false
        settle(outcome, message: message, pieces: sentPieces, wasRequest: wasRequest)
    }

    private func settle(_ outcome: ShareDeliveryOutcome, message: String, pieces sent: [ProfileQuickPiece],
                        wasRequest: Bool) {
        switch outcome {
        case .sent: notice = wasRequest ? .requested : .sent
        case .queued: notice = .queued
        case .failed(let reason):
            if text.isEmpty { text = message }
            pieces = sent + pieces.filter { piece in !sent.contains { $0.id == piece.id } }
            notice = .failed(reason: reason)
        }
        if let notice { onOutcome(notice) }
    }

    private var recipient: ShareRecipient {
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
