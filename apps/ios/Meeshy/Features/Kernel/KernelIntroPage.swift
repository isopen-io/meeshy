import MeeshySDK
import MeeshyUI
import SwiftUI

/// La présentation du Kernel (#26027), dans l'ordre où on la balaie : à quoi il
/// sert, comment y ranger, pourquoi personne d'autre ne le lit, ce qui arrive si
/// quelqu'un force.
nonisolated enum KernelIntroPage: Int, CaseIterable, Identifiable, Sendable {
    case purpose
    case adding
    case privacy
    case defense

    var id: Int { rawValue }
    var next: KernelIntroPage? { KernelIntroPage(rawValue: rawValue + 1) }
    var previous: KernelIntroPage? { KernelIntroPage(rawValue: rawValue - 1) }
}

/// Ce qui se range dans le Kernel, annoncé seulement une fois livré (#26060) : les quatre dossiers partout ; un message, et le
/// lien d'une publication ou d'une communauté, quand ce serveur sait les garder. Y déplacer une conversation (#26057) ne se dit pas encore.
nonisolated enum KernelIntroKind: Hashable, Identifiable, Sendable {
    case folder(KernelCategory)
    case message
    case publication
    case community

    var id: Self { self }

    static let folders = KernelCategory.allCases.map(KernelIntroKind.folder)
    /// Le message en dernier : c'est lui que l'on voit au centre du coffre.
    static let kept: [KernelIntroKind] = [.community, .publication, .message]

    /// Les tuiles, par rangées : ce qui se copie, puis ce que ce serveur garde en plus.
    static func rows(keepsMessages: Bool) -> [[KernelIntroKind]] {
        keepsMessages ? [folders, kept.reversed()] : [folders]
    }
}

@MainActor extension KernelIntroKind {
    var title: String {
        switch self {
        case .folder(let category): KernelCategoryLabel.title(category)
        case .message: String(localized: "kernel.intro.kind.messages", defaultValue: "Messages")
        case .publication: KernelBookmarkCopy.folder
        case .community: KernelBookmarkCopy.communities
        }
    }

    var symbol: String {
        switch self {
        case .folder(let category): KernelCategoryLabel.icon(category)
        case .message: "bubble.left.fill"
        case .publication: KernelBookmarkCopy.symbol("POST")
        case .community: KernelBookmarkCopy.symbol(KernelCommunityMark.type)
        }
    }

    var tint: Color {
        switch self {
        case .folder(let category): KernelCategoryLabel.tint(category)
        case .message: MeeshyColors.tileSaffron
        case .publication: MeeshyColors.tileCoral
        case .community: MeeshyColors.tileTeal
        }
    }
}

/// Revoir la présentation depuis les réglages du Kernel : elle se tourne et se ferme, elle ne crée rien.
nonisolated enum KernelIntroReplay {
    static func nextPage(after page: KernelIntroPage) -> KernelIntroPage? { page.next }
}

/// L'échelle des échecs telle que la loi l'applique (`KernelAttemptPolicy`),
/// regroupée en paliers : aucun nombre n'est recopié à l'écran.
nonisolated enum KernelAttemptLadder {
    struct Rung: Equatable, Identifiable, Sendable {
        let first: Int
        let last: Int
        let lockFor: TimeInterval
        let destroys: Bool

        var id: Int { first }
    }

    static let rungs: [Rung] = (1...KernelAttemptPolicy.destroyAt).reduce(into: []) { rungs, failures in
        let outcome = KernelAttemptPolicy.outcome(afterFailures: failures)
        guard outcome.destroy || outcome.lockFor > 0 else { return }
        if let previous = rungs.last, previous.last == failures - 1, previous.lockFor == outcome.lockFor, !outcome.destroy {
            rungs[rungs.count - 1] = Rung(first: previous.first, last: failures, lockFor: previous.lockFor, destroys: false)
        } else {
            rungs.append(Rung(first: failures, last: failures, lockFor: outcome.lockFor, destroys: outcome.destroy))
        }
    }

    static func reached(after failures: Int) -> Rung? { rungs.last { $0.first <= failures } }
}

/// L'horloge d'une scène : des battements comptés, le dernier tenu plus longtemps
/// parce qu'il raconte tout. Animations réduites : la scène reste sur ce dernier battement.
nonisolated enum KernelSceneClock {
    static func plays(isCurrent: Bool, isActive: Bool, reduceMotion: Bool) -> Bool {
        isCurrent && isActive && !reduceMotion
    }

    static func firstBeat(of count: Int, reduceMotion: Bool) -> Int { reduceMotion ? count - 1 : 0 }

    static func next(after beat: Int, of count: Int) -> Int { beat + 1 < count ? beat + 1 : 0 }

    static func hold(on beat: Int, of count: Int) -> Duration { .milliseconds(beat == count - 1 ? 3_200 : 850) }

    /// Attend un battement ; `false` quand la page a été quittée pendant l'attente.
    static func waited(_ duration: Duration) async -> Bool {
        do { try await Task.sleep(for: duration) } catch { return false }
        return !Task.isCancelled
    }
}

/// Un exemple de chaque type de code, noté par la vraie règle de solidité.
extension KernelCodeKind {
    /// Le code que l'aperçu tape : il respecte les règles qu'il illustre.
    nonisolated var sample: String { self == .digits ? "849273" : "k7m2p9xa" }

    nonisolated var sampleStrength: Int {
        KernelCodeChecklist.evaluate(sample, kind: self, personalWords: []).strength
    }
}

/// Les textes de la présentation : un titre, une phrase, sans jargon.
enum KernelIntroCopy {
    static var skip: String { String(localized: "kernel.intro.skip", defaultValue: "Passer") }
    static var replay: String { String(localized: "kernel.intro.replay", defaultValue: "Revoir la présentation") }
    static var done: String { String(localized: "kernel.intro.done", defaultValue: "J'ai compris") }

    static func title(_ page: KernelIntroPage) -> String {
        switch page {
        case .purpose: KernelSetupCopy.welcomeTitle
        case .adding: String(localized: "kernel.intro.adding.title", defaultValue: "Ranges-y ce que tu veux garder")
        case .privacy: String(localized: "kernel.intro.privacy.title", defaultValue: "Ton code reste à toi")
        case .defense: String(localized: "kernel.intro.defense.title", defaultValue: "Il se détruit si on le force")
        }
    }

    static func body(_ page: KernelIntroPage, alertsByMail: Bool,
                     keepsMessages: Bool = KernelKeptAvailability.shared.verdict() == .served) -> String {
        let attempts = KernelAttemptPolicy.destroyAt
        switch page {
        case .purpose: return keepsMessages ? KernelSetupCopy.welcomeBodyKept : KernelSetupCopy.welcomeBody
        case .adding where keepsMessages:
            return String(localized: "kernel.intro.adding.body.messages", defaultValue: "Appui long sur un message, un média ou un fichier, ou menu « … » d'une publication ou d'une communauté, puis « \(MessageActionVerb.keepInKernel.label) ».")
        case .adding:
            return String(localized: "kernel.intro.adding.body", defaultValue: "Appui long sur une photo, une vidéo, un son ou un fichier, puis « \(MessageActionVerb.keepInKernel.label) ».")
        case .privacy:
            return String(localized: "kernel.intro.privacy.body", defaultValue: "Tout est chiffré sur ton téléphone. Meeshy ne reçoit ni ne retrouve ton code.")
        case .defense:
            return alertsByMail
                ? String(localized: "kernel.intro.defense.body.mail", defaultValue: "Chaque palier d'erreurs : pause et mail d'alerte. À \(attempts) erreurs, tout s'efface.")
                : String(localized: "kernel.intro.defense.body", defaultValue: "À chaque palier d'erreurs, pause. À \(attempts) erreurs de suite, tout est effacé.")
        }
    }

    static func pageOf(_ page: KernelIntroPage) -> String {
        String(localized: "kernel.intro.page", defaultValue: "Page \(page.rawValue + 1) sur \(KernelIntroPage.allCases.count)")
    }

    /// « 1 h », « 48 h » : la durée d'une pause, lue dans la loi.
    static func pause(_ rung: KernelAttemptLadder.Rung) -> String {
        rung.destroys ? KernelSetupCopy.destroyed : MediaFormat.duration(rung.lockFor, style: .twoUnitsAbbreviated)
    }

    static func attempts(_ rung: KernelAttemptLadder.Rung) -> String {
        rung.first == rung.last ? rung.first.formatted() : "\(rung.first.formatted())–\(rung.last.formatted())"
    }
}
