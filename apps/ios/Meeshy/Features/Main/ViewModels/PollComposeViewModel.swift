import Combine
import Foundation
import MeeshySDK

/// Une ligne d'option du brouillon. Son identité tient quand une voisine est
/// retirée : le champ garde son texte et son focus.
nonisolated struct PollDraftOption: Identifiable, Equatable {
    let id: UUID
    var text: String

    init(id: UUID = UUID(), text: String = "") {
        self.id = id
        self.text = text
    }
}

/// Ce qui a empêché le sondage de partir, dit à l'auteur ; le brouillon reste.
nonisolated enum PollComposeFailure: Equatable {
    /// La conversation est chiffrée de bout en bout.
    case endToEnd
    case offline
    case refused

    static func of(_ error: Error) -> PollComposeFailure {
        if PollErrorCode.refusal(of: error) == .e2eeUnsupported { return .endToEnd }
        if case MeeshyError.network = error { return .offline }
        return error is URLError ? .offline : .refused
    }
}

/// Ce que le brouillon doit DIRE avant l'envoi. Une question vide ou trop peu
/// d'options ne se disent pas : l'envoi reste simplement désactivé.
nonisolated enum PollComposeNotice: Equatable {
    case duplicateOption
    case questionTooLong
    case optionTooLong

    init?(_ issue: PollDraftIssue) {
        switch issue {
        case .duplicateOption: self = .duplicateOption
        case .questionTooLong: self = .questionTooLong
        case .optionTooLong: self = .optionTooLong
        case .questionEmpty, .tooFewOptions, .tooManyOptions, .optionEmpty, .closesAtInPast: return nil
        }
    }
}

/// La feuille « Nouveau sondage » (#12640) : une question, de deux à dix
/// options, « Plusieurs réponses » et « Vote anonyme ». Ne part que ce que la
/// passerelle acceptera (`PollCreateRequest.issues`). L'identifiant d'envoi est
/// tiré UNE fois : un second essai après une coupure ne crée pas deux sondages.
@MainActor
final class PollComposeViewModel: ObservableObject {
    nonisolated deinit {}

    @Published var question = ""
    @Published private(set) var options = [PollDraftOption(), PollDraftOption()]
    @Published var multipleChoice = false
    @Published var anonymous = false
    @Published private(set) var isSending = false
    @Published private(set) var failure: PollComposeFailure?

    private let conversationId: String
    fileprivate(set) var originalLanguage: String?
    private let service: PollServiceProviding
    private let clientMessageId: String
    private let mayCreate: () -> Bool
    /// Le sondage est parti : le fil le sait sans attendre son message.
    private let onSent: () -> Void
    private let now: () -> Date

    /// `mayCreate` est relu à l'envoi : faux, la question ne quitte pas l'appareil.
    init(
        conversationId: String,
        originalLanguage: String?,
        service: PollServiceProviding,
        clientMessageId: String = ClientMessageId.generate(),
        mayCreate: @escaping () -> Bool,
        onSent: @escaping () -> Void = {},
        now: @escaping () -> Date = { Date() }
    ) {
        self.conversationId = conversationId
        self.originalLanguage = originalLanguage
        self.service = service
        self.clientMessageId = clientMessageId
        self.mayCreate = mayCreate
        self.onSent = onSent
        self.now = now
    }

    /// Le brouillon tel qu'il partirait : rogné, options vides retirées.
    var request: PollCreateRequest {
        PollCreateRequest(
            question: question,
            options: options.map(\.text),
            multipleChoice: multipleChoice,
            anonymous: anonymous,
            clientMessageId: clientMessageId,
            originalLanguage: originalLanguage
        ).cleaned()
    }

    var issues: [PollDraftIssue] { request.issues(now: now()) }

    var canSend: Bool { !isSending && issues.isEmpty }

    var notice: PollComposeNotice? { issues.compactMap { PollComposeNotice($0) }.first }

    var canAddOption: Bool { options.count < PollLimits.maxOptions }

    var canRemoveOption: Bool { options.count > PollLimits.minOptions }

    func addOption() {
        guard canAddOption else { return }
        options = options + [PollDraftOption()]
    }

    func removeOption(id: UUID) {
        guard canRemoveOption else { return }
        options = options.filter { $0.id != id }
    }

    func setOptionText(_ text: String, id: UUID) {
        options = options.map { $0.id == id ? PollDraftOption(id: id, text: text) : $0 }
    }

    /// Rend `true` quand le sondage est parti ; sinon `failure` dit pourquoi.
    func send() async -> Bool {
        guard canSend else { return false }
        guard mayCreate() else {
            failure = .endToEnd
            return false
        }
        isSending = true
        failure = nil
        defer { isSending = false }
        do {
            _ = try await service.create(conversationId: conversationId, request: request)
            onSent()
            return true
        } catch {
            failure = PollComposeFailure.of(error)
            return false
        }
    }
}

/// Le sondage commencé dans une conversation : il appartient à la conversation, pas à la page qui le montre. Fermer le
/// panneau, l'étendre ou changer d'onglet le rend tel quel ; seuls l'envoi réussi et « Annuler » l'effacent.
@MainActor
final class PollDraftKeeper {
    nonisolated deinit {}

    private var current: PollComposeViewModel?

    /// La langue suit la barre : c'est celle du moment qui part avec le sondage.
    func draft(originalLanguage: String?, make: () -> PollComposeViewModel) -> PollComposeViewModel {
        let draft = current ?? make()
        draft.originalLanguage = originalLanguage
        current = draft
        return draft
    }

    func clear(_ draft: PollComposeViewModel) {
        if current === draft { current = nil }
    }
}
