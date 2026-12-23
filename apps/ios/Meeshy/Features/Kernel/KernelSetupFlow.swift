import Foundation
import MeeshySDK

/// Le type du code du Kernel (N1a) : l'alphanumérique est recommandé.
nonisolated enum KernelCodeKind: Equatable, Sendable {
    case alphanumeric
    case digits

    var minimumLength: Int { self == .alphanumeric ? 8 : 6 }
}

/// L'assistant de création du Kernel (N0 → N2d, #22450) : une décision par
/// écran, cinq étapes numérotées, retour sans perte jusqu'à la fermeture.
/// Aucune erreur de création ni de confirmation ne compte comme un échec : le
/// Kernel n'existe pas encore. Les codes ne vivent qu'ici, en mémoire, et
/// s'effacent dès la création.
nonisolated struct KernelSetupFlow: Equatable, Sendable {
    enum Step: Equatable, Sendable {
        case welcome
        case codeKind
        case createCode
        case confirmCode
        case consent
        case categories
        case categoryCode(KernelCategory)
        case categoryConfirm(KernelCategory)
        case creating
        case ready
        case interrupted
        /// Le Kernel existe, mais des codes de dossier n'ont pas pu être posés :
        /// ils restent en mémoire jusqu'à être appliqués ou abandonnés.
        case ownCodesPending
    }

    static let totalSteps = 5

    private(set) var step: Step = .welcome
    /// La page de la présentation (#26027) : on y revient depuis le type de code.
    private(set) var introPage: KernelIntroPage = .purpose
    private(set) var kind: KernelCodeKind = .alphanumeric
    private(set) var code: String?
    var draft = ""
    var acceptedNoRecovery = false
    private(set) var ownCode: Set<KernelCategory> = []
    private(set) var categoryCodes: [KernelCategory: String] = [:]
    private(set) var mismatch = false
    /// Les dossiers dont le code propre est effectivement posé.
    private(set) var appliedOwn = 0
    private var pendingCategoryCode: String?

    var stepNumber: Int? {
        switch step {
        case .codeKind: return 1
        case .createCode: return 2
        case .confirmCode: return 3
        case .consent: return 4
        case .categories, .categoryCode, .categoryConfirm, .interrupted: return 5
        case .welcome, .creating, .ready, .ownCodesPending: return nil
        }
    }

    var canGoBack: Bool {
        switch step {
        case .welcome, .creating, .ready, .ownCodesPending: return false
        default: return true
        }
    }

    mutating func start() { step = .codeKind }

    mutating func showIntroPage(_ page: KernelIntroPage) {
        guard step == .welcome else { return }
        introPage = page
    }

    /// Le bouton de la présentation : la page suivante, ou la création depuis la dernière.
    mutating func continueIntro() {
        guard step == .welcome else { return }
        guard let next = introPage.next else { start(); return }
        introPage = next
    }

    mutating func chooseKind(_ newKind: KernelCodeKind) {
        guard newKind != kind else { return }
        kind = newKind
        draft = ""
        code = nil
    }

    mutating func continueFromKind() { step = .createCode }

    /// Le code tapé passe à la confirmation s'il respecte toutes les règles.
    mutating func submitCode(personalWords: [String]) -> Bool {
        guard KernelCodeChecklist.evaluate(draft, kind: kind, personalWords: personalWords).passes else { return false }
        code = draft
        mismatch = false
        step = .confirmCode
        return true
    }

    mutating func confirm(_ entered: String) {
        guard entered == code else { mismatch = true; return }
        mismatch = false
        step = .consent
    }

    mutating func restart() {
        code = nil
        draft = ""
        mismatch = false
        step = .createCode
    }

    mutating func acceptConsent() {
        guard acceptedNoRecovery else { return }
        step = .categories
    }

    mutating func toggle(_ category: KernelCategory) {
        if ownCode.contains(category) {
            ownCode.remove(category)
            categoryCodes[category] = nil
        } else {
            ownCode.insert(category)
        }
    }

    mutating func skipCategories() {
        ownCode = []
        categoryCodes = [:]
        step = .creating
    }

    mutating func finishCategories() { step = nextCategoryStep }

    /// Le code propre d'une catégorie (K-cat2) : la même règle que tout code du
    /// Kernel ; rend le motif d'un refus, `nil` quand on passe à la confirmation.
    mutating func submitCategoryCode(_ entered: String, for category: KernelCategory) -> String? {
        if let reason = KernelCodeRule.rejection(for: entered) { return reason }
        pendingCategoryCode = entered
        mismatch = false
        step = .categoryConfirm(category)
        return nil
    }

    mutating func confirmCategoryCode(_ entered: String, for category: KernelCategory) {
        guard entered == pendingCategoryCode else {
            mismatch = true
            pendingCategoryCode = nil
            step = .categoryCode(category)
            return
        }
        categoryCodes[category] = entered
        pendingCategoryCode = nil
        mismatch = false
        step = nextCategoryStep
    }

    mutating func creationFailed() { step = .interrupted }

    mutating func retry() { step = .creating }

    mutating func created() { created(remaining: [:], applied: 0) }

    /// Le Kernel existe : le code s'efface ; les codes de dossier pas encore
    /// posés restent, et l'assistant le dit (jamais un « prêt » qui mentirait).
    mutating func created(remaining: [KernelCategory: String], applied: Int) {
        code = nil
        draft = ""
        pendingCategoryCode = nil
        categoryCodes = remaining
        appliedOwn += applied
        step = remaining.isEmpty ? .ready : .ownCodesPending
    }

    /// « Garder le code du Kernel » : ces dossiers héritent, et on le sait.
    mutating func abandonOwnCodes() {
        ownCode.subtract(categoryCodes.keys)
        categoryCodes = [:]
        step = .ready
    }

    /// On a quitté la page : un assistant pas encore créé repart de zéro, sans
    /// rien garder du code ; une création en vol et des codes de dossier en
    /// attente restent.
    mutating func pageLeft() {
        switch step {
        case .creating, .ownCodesPending, .ready: return
        default: self = KernelSetupFlow()
        }
    }

    mutating func back() {
        mismatch = false
        switch step {
        case .codeKind: step = .welcome
        case .createCode: step = .codeKind
        case .confirmCode:
            draft = code ?? draft
            step = .createCode
        case .consent:
            draft = code ?? draft
            step = .createCode
        case .categories: step = .consent
        case .categoryCode: step = .categories
        case .categoryConfirm(let category):
            pendingCategoryCode = nil
            step = .categoryCode(category)
        case .interrupted: step = .categories
        case .welcome, .creating, .ready, .ownCodesPending: break
        }
    }

    private var nextCategoryStep: Step {
        let missing = KernelCategory.allCases.first { ownCode.contains($0) && categoryCodes[$0] == nil }
        return missing.map(Step.categoryCode) ?? .creating
    }
}

/// Les règles cochées pendant la frappe (N1b) et la jauge de solidité.
nonisolated struct KernelCodeChecklist: Equatable, Sendable {
    let kind: KernelCodeKind
    let longEnough: Bool
    let mixesLettersAndDigits: Bool
    let notASequence: Bool
    let notPersonal: Bool
    let length: Int

    var passes: Bool {
        longEnough && notASequence && notPersonal && (kind == .digits || mixesLettersAndDigits)
    }

    /// 0 à 4 ; un code à chiffres plafonne à 2 (« plus rapide, moins robuste »).
    var strength: Int {
        switch kind {
        case .digits: return passes ? 2 : (longEnough ? 1 : 0)
        case .alphanumeric:
            guard passes else { return [longEnough, mixesLettersAndDigits, notASequence, notPersonal].filter { $0 }.count / 2 }
            return length >= 12 ? 4 : 3
        }
    }

    private static let sequences = ["0123456789012345", "9876543210987654", "azertyuiop", "qwertyuiop", "qwertzuiop",
                                    "abcdefghijklmnopqrstuvwxyz", "poiuytreza", "poiuytrewq"]

    static func evaluate(_ code: String, kind: KernelCodeKind, personalWords: [String]) -> KernelCodeChecklist {
        let lowered = code.lowercased()
        let hasLetter = code.contains { $0.isLetter }
        let hasDigit = code.contains { $0.isNumber }
        let words = personalWords.map { $0.lowercased() }.filter { $0.count >= 3 }
        let sequence = !code.isEmpty && (Set(lowered).count == 1 || sequences.contains { seq in
            seq.contains(lowered) || leadingRun(of: lowered, in: seq) >= 6
        })
        return KernelCodeChecklist(
            kind: kind,
            longEnough: code.count >= kind.minimumLength,
            mixesLettersAndDigits: hasLetter && hasDigit,
            notASequence: !sequence,
            notPersonal: !KernelCodeRule.isDateShaped(code) && !words.contains { lowered.contains($0) },
            length: code.count)
    }

    /// La longueur du début du code qui suit une suite (« azerty12 » : 6).
    private static func leadingRun(of code: String, in sequence: String) -> Int {
        let chars = Array(code)
        return (1...max(1, chars.count)).reversed().first { sequence.contains(String(chars.prefix($0))) } ?? 0
    }
}

/// L'adresse des alertes, masquée (N2a) : « a•••@exemple.com ».
nonisolated enum KernelAlertAddress {
    static func masked(_ email: String?) -> String? {
        guard let email, let at = email.firstIndex(of: "@"), at != email.startIndex else { return nil }
        return "\(email[email.startIndex])•••\(email[at...])"
    }
}
