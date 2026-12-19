import Combine
import Foundation
import MeeshyE2EE

/// Ce que l'écran dit après la lecture d'un code (#12520). Seul `verified`
/// vient d'une comparaison réussie.
nonisolated enum SafetyNumberScanNotice: Equatable, Sendable, Identifiable {
    case verified
    /// Un numéro de sécurité lisible, mais pas celui de ce contact pour cet appareil.
    case different
    case unsupportedVersion
    case unreadable
    /// Le coffre n'a pas répondu : rien n'a été comparé.
    case failed

    var id: Self { self }

    static func of(_ scan: E2EESafetyNumberScan?) -> SafetyNumberScanNotice {
        switch scan?.verdict {
        case .match: .verified
        case .mismatch: .different
        case .unsupportedVersion: .unsupportedVersion
        case .unreadable: .unreadable
        case nil: .failed
        }
    }

    var title: String {
        switch self {
        case .verified:
            String(localized: "security.verify.result.match", defaultValue: "Numéros identiques", bundle: .main)
        case .different:
            String(localized: "security.verify.result.mismatch", defaultValue: "Numéros différents", bundle: .main)
        case .unsupportedVersion:
            String(localized: "security.verify.result.version", defaultValue: "Mettez Meeshy à jour pour lire ce code", bundle: .main)
        case .unreadable:
            String(localized: "security.verify.result.unreadable", defaultValue: "Ce n’est pas un numéro de sécurité", bundle: .main)
        case .failed:
            String(localized: "security.verify.result.failed", defaultValue: "La comparaison a échoué", bundle: .main)
        }
    }
}

/// Les mots de l'état de vérification d'un contact, tous appareils confondus.
nonisolated enum SafetyNumberStandingText {
    static func label(_ standing: E2EEPeerVerificationStanding) -> String {
        switch standing {
        case .unavailable:
            String(localized: "security.verify.unavailable.title", defaultValue: "Vérification indisponible", bundle: .main)
        case .unverified:
            String(localized: "security.verify.standing.unverified", defaultValue: "Non vérifié", bundle: .main)
        case .partiallyVerified:
            String(localized: "security.verify.standing.partial", defaultValue: "Un appareil reste à vérifier", bundle: .main)
        case .verified:
            String(localized: "security.verify.standing.verified", defaultValue: "Vérifié", bundle: .main)
        }
    }
}

/// Les numéros de sécurité du contact d'un tête-à-tête chiffré de bout en bout,
/// et la lecture de son code. Rien n'est dit « vérifié » sans un code lu qui
/// correspond ; un changement chez le contact relit le coffre.
final class SafetyNumberVerificationModel: ObservableObject {
    enum LoadState: Equatable {
        case loading, loaded, unavailable
    }

    @Published private(set) var numbers: [E2EESafetyNumber] = []
    @Published private(set) var loadState: LoadState = .loading
    @Published var notice: SafetyNumberScanNotice?
    /// Bat, sur le fil principal, quand le coffre a pu apprendre un changement.
    let revisions: AnyPublisher<Void, Never>

    private let provider: any EndToEndSafetyNumberProviding
    private let peerUserId: String
    private let account: String
    /// Un code lu pendant qu'un autre est comparé n'est pas lu.
    private var comparing = false

    init(
        peerUserId: String,
        account: String,
        provider: any EndToEndSafetyNumberProviding = EndToEndMessagingRuntime.shared
    ) {
        self.peerUserId = peerUserId
        self.account = account
        self.provider = provider
        self.revisions = provider.securityRevisions.receive(on: DispatchQueue.main).eraseToAnyPublisher()
    }

    nonisolated deinit {}

    var standing: E2EEPeerVerificationStanding { .of(numbers) }

    func load() async {
        guard !peerUserId.isEmpty, !account.isEmpty,
              let read = await provider.safetyNumbers(of: peerUserId, as: account), !read.isEmpty
        else {
            numbers = []
            loadState = .unavailable
            return
        }
        if read != numbers { numbers = read }
        loadState = .loaded
    }

    /// Le texte d'un QR lu par la caméra.
    func scanned(_ payload: String) async {
        guard notice == nil, !comparing else { return }
        comparing = true
        defer { comparing = false }
        let scan = await provider.verifySafetyNumber(scanned: payload, of: peerUserId, as: account)
        notice = .of(scan)
        await load()
    }
}
