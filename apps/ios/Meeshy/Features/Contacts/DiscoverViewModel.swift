import SwiftUI
import MeeshySDK
import MeeshyUI

/// La recherche de personnes de la vue Amis et l'invitation par e-mail (#21317).
///
/// La recherche part à DEUX caractères au moins : la passerelle refuse une requête vide, et la liste
/// à requête vide d'autrefois est remplacée par les suggestions du jour (`FriendSuggestionsViewModel`).
@MainActor
final class DiscoverViewModel: ObservableObject {
    nonisolated static let minimumQueryLength = 2

    @Published var searchResults: [UserSearchResult] = []
    @Published var searchQuery: String = ""
    @Published var loadState: LoadState = .idle
    @Published var emailText: String = "" {
        didSet { if !emailText.isEmpty { invitedEmail = nil } }
    }
    /// L'adresse que la dernière invitation a atteinte : la carte le dit sous son bouton
    /// « Envoyer », jamais un toast en haut de l'écran. Effacée dès qu'on tape la suivante.
    @Published private(set) var invitedEmail: String?
    /// La personne a quitté le champ (ou validé au clavier) : la ligne d'aide peut parler.
    @Published var hasLeftEmailField = false
    @Published private(set) var isSendingInvite = false
    /// Le dernier refus de la passerelle, effacé au prochain envoi.
    @Published private(set) var lastInvitationRefusal: EmailInvitationRefusal?

    var isSearching: Bool { loadState == .loading }

    /// Ce qui est tapé, sans ses blancs.
    var trimmedQuery: String { searchQuery.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// Vrai quand la saisie est une recherche : les sections de la vue Amis lui cèdent la place.
    var isQueryActive: Bool { trimmedQuery.count >= Self.minimumQueryLength }

    /// L'adresse du compte, posée par la carte qui l'affiche : on ne s'invite pas soi-même.
    var accountEmail: String?

    private let friendService: FriendServiceProviding
    private let userService: UserServiceProviding

    init(
        friendService: FriendServiceProviding = FriendService.shared,
        userService: UserServiceProviding = UserService.shared,
        accountEmail: String? = nil
    ) {
        self.friendService = friendService
        self.userService = userService
        self.accountEmail = accountEmail
    }

    nonisolated deinit {}

    // MARK: - Search

    /// Recherche réseau pour la saisie courante. Sous deux caractères, rien ne part et les résultats se vident.
    func performSearch() async {
        let query = trimmedQuery
        guard query.count >= Self.minimumQueryLength else {
            searchResults = []
            loadState = .idle
            return
        }
        loadState = .loading
        do {
            let results = try await userService.searchUsers(query: query, limit: 20, offset: 0)
            guard isCurrentQuery(query) else { return }
            searchResults = results
            loadState = .loaded
        } catch {
            guard isCurrentQuery(query) else { return }
            searchResults = []
            loadState = .error(error.localizedDescription)
        }
    }

    /// Chaque frappe lance sa recherche, et les réponses reviennent dans le
    /// désordre : celle de « ab » arrivée après « abc » remplaçait ses
    /// résultats, et une requête en vol remplissait un champ déjà vidé. Seule
    /// la réponse à ce qui est ENCORE tapé s'affiche.
    private func isCurrentQuery(_ query: String) -> Bool {
        trimmedQuery == query
    }

    // MARK: - Email Invitation

    var emailVerdict: EmailInvitationAddressRule.Verdict {
        EmailInvitationAddressRule.verdict(for: emailText, ownEmail: accountEmail)
    }

    var canSendInvitation: Bool { emailVerdict == .valid && !isSendingInvite }

    /// La ligne sous le champ : rien à la première lettre, l'aide après un @ ou en quittant le champ.
    var emailHint: String? {
        guard EmailInvitationAddressRule.showsHint(for: emailVerdict, text: emailText, hasLeftField: hasLeftEmailField) else { return nil }
        return EmailInvitationAddressRule.hintText(for: emailVerdict)
    }

    /// Pourquoi « Envoyer » est grisé, pour VoiceOver. `nil` quand il est actif.
    var sendUnavailableReason: String? {
        if isSendingInvite {
            return String(localized: "contacts.discover.invite.unavailable.sending", defaultValue: "Envoi en cours", bundle: .main)
        }
        return EmailInvitationAddressRule.unavailableReason(for: emailVerdict)
    }

    func sendEmailInvitation() async {
        guard !isSendingInvite, emailVerdict == .valid else { return }
        let email = EmailInvitationAddressRule.normalized(emailText)
        isSendingInvite = true
        invitedEmail = nil
        lastInvitationRefusal = nil
        do {
            try await friendService.sendEmailInvitation(email: email)
            emailText = ""
            hasLeftEmailField = false
            invitedEmail = email
            HapticFeedback.success()
        } catch {
            let refusal = EmailInvitationRefusal.classify(error)
            lastInvitationRefusal = refusal
            FeedbackToastManager.shared.showError(refusal.message())
        }
        isSendingInvite = false
    }
}

// MARK: - Avant l'envoi

/// Ce que l'adresse saisie permet, avant tout envoi. Le format est celui du parrainage
/// (`ReferralInviteRule`) : une partie locale, un @, un domaine à point, aucun blanc.
nonisolated enum EmailInvitationAddressRule {
    enum Verdict: Equatable, Sendable {
        case empty
        case incomplete
        case ownAddress
        case valid
    }

    static func normalized(_ text: String) -> String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    static func verdict(for text: String, ownEmail: String?) -> Verdict {
        let address = normalized(text)
        guard !address.isEmpty else { return .empty }
        guard ReferralInviteRule.isPlausibleEmail(address) else { return .incomplete }
        guard let own = ownEmail.map(normalized), !own.isEmpty,
              own.caseInsensitiveCompare(address) == .orderedSame else { return .valid }
        return .ownAddress
    }

    /// Une adresse incomplète ne se reproche qu'une fois le @ tapé ou le champ quitté.
    static func showsHint(for verdict: Verdict, text: String, hasLeftField: Bool) -> Bool {
        switch verdict {
        case .empty, .valid: return false
        case .ownAddress: return true
        case .incomplete: return hasLeftField || text.contains("@")
        }
    }

    static func hintText(for verdict: Verdict, bundle: Bundle = .main) -> String? {
        switch verdict {
        case .empty, .valid: return nil
        case .incomplete: return incomplete(bundle)
        case .ownAddress: return ownAddress(bundle)
        }
    }

    static func unavailableReason(for verdict: Verdict, bundle: Bundle = .main) -> String? {
        switch verdict {
        case .valid: return nil
        case .empty:
            return String(localized: "contacts.discover.invite.unavailable.empty", defaultValue: "Saisis une adresse e-mail.", bundle: bundle)
        case .incomplete: return incomplete(bundle)
        case .ownAddress: return ownAddress(bundle)
        }
    }

    private static func incomplete(_ bundle: Bundle) -> String {
        String(localized: "contacts.discover.invite.error.incomplete", defaultValue: "Adresse incomplète", bundle: bundle)
    }

    private static func ownAddress(_ bundle: Bundle) -> String {
        String(localized: "contacts.discover.invite.error.own-address", defaultValue: "C'est ton adresse.", bundle: bundle)
    }
}

// MARK: - Après un refus

/// Ce qu'un refus de `POST /invitations/email` DIT à l'écran.
///
/// La passerelle pose un `code` machine à côté de sa phrase française. L'écran lit le CODE
/// (`StoryPublishRetryPolicy.rejectionCode`, comme `EmailProofRefusal`) et rend la phrase du
/// catalogue. Le statut ne sert qu'au 429 et au 503, dont le corps ne garde pas le code.
///
/// `EMAIL_NOT_VERIFIED` passe d'abord par la porte globale (`EmailVerificationGate`) : elle
/// ouvre la validation puis rejoue l'envoi. Ce cas ne parle que si la personne la ferme.
nonisolated enum EmailInvitationRefusal: Equatable, Sendable {
    case invalidAddress
    case alreadyOnMeeshy
    case optedOut
    case tooManyInvitations
    case emailServiceUnavailable
    case emailNotVerified
    case offline
    case unexpected

    static let validationErrorCode = "VALIDATION_ERROR"
    static let userAlreadyExistsCode = "USER_ALREADY_EXISTS"
    static let optedOutCode = "INVITATION_OPTED_OUT"
    static let rateLimitCode = "RATE_LIMIT_EXCEEDED"
    static let emailServiceUnavailableCodes: Set<String> = ["EMAIL_SERVICE_UNAVAILABLE", "EMAIL_UNAVAILABLE"]

    static func classify(_ error: Error) -> EmailInvitationRefusal {
        if error is URLError { return .offline }
        switch MeeshyError.from(error) {
        case .network:
            return .offline
        case .rejected(let rejection):
            return classify(code: rejection.code, statusCode: rejection.statusCode)
        case .forbidden:
            return classify(code: StoryPublishRetryPolicy.rejectionCode(error), statusCode: 403)
        case .server(let statusCode, _):
            return classify(code: nil, statusCode: statusCode)
        case .auth, .message, .media, .unknown:
            return .unexpected
        }
    }

    static func classify(code: String?, statusCode: Int) -> EmailInvitationRefusal {
        switch code {
        case validationErrorCode: return .invalidAddress
        case userAlreadyExistsCode: return .alreadyOnMeeshy
        case optedOutCode: return .optedOut
        case rateLimitCode: return .tooManyInvitations
        case EmailVerificationGate.refusalCode: return .emailNotVerified
        case let code? where emailServiceUnavailableCodes.contains(code): return .emailServiceUnavailable
        default: break
        }
        switch statusCode {
        case 429: return .tooManyInvitations
        case 503: return .emailServiceUnavailable
        default: return .unexpected
        }
    }

    func message(bundle: Bundle = .main) -> String {
        switch self {
        case .invalidAddress:
            return String(localized: "contacts.discover.invite.error.invalid-address", defaultValue: "Cette adresse e-mail n'est pas valide.", bundle: bundle)
        case .alreadyOnMeeshy:
            return String(localized: "contacts.discover.invite.error.already-on-meeshy", defaultValue: "Cette personne est déjà sur Meeshy. Cherche-la dans Amis pour l'ajouter.", bundle: bundle)
        case .optedOut:
            return String(localized: "contacts.discover.invite.error.opted-out", defaultValue: "Cette adresse ne souhaite plus recevoir d'invitations.", bundle: bundle)
        case .tooManyInvitations:
            return String(localized: "contacts.discover.invite.error.too-many", defaultValue: "Trop d'invitations envoyées. Réessaie dans une heure.", bundle: bundle)
        case .emailServiceUnavailable:
            return String(localized: "contacts.discover.invite.error.email-unavailable", defaultValue: "L'envoi d'e-mails est indisponible pour le moment. Réessaie plus tard.", bundle: bundle)
        case .emailNotVerified:
            return String(localized: "contacts.discover.invite.error.email-not-verified", defaultValue: "Confirme ton adresse e-mail pour inviter quelqu'un.", bundle: bundle)
        case .offline:
            return String(localized: "contacts.discover.invite.error.offline", defaultValue: "Pas de connexion. Réessaie une fois en ligne.", bundle: bundle)
        case .unexpected:
            return String(localized: "contacts.discover.invite.error", defaultValue: "Impossible d'envoyer l'invitation", bundle: bundle)
        }
    }
}
