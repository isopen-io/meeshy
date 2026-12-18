import SwiftUI
import MeeshySDK
import MeeshyUI

/// **L'appui long sur (@) : les dix membres les plus actifs** (F5, #24356).
/// Calculé sur l'appareil, depuis les messages déjà chargés : aucune requête.
/// Le pseudo choisi s'insère au curseur. Une conversation directe n'a qu'un
/// interlocuteur : rien à choisir, donc pas de menu.
nonisolated enum ComposerMostActiveMention {
    static let limit = 10

    /// Le menu n'existe que là où il y a plusieurs personnes à départager.
    static func offered(conversationType: String?) -> Bool {
        guard let conversationType, !conversationType.isEmpty else { return false }
        return conversationType != "direct"
    }

    /// `senders` : un auteur par message, dans l'ordre du fil (le plus récent
    /// en dernier). Le plus de messages d'abord ; à égalité, le plus récent.
    static func ranked(senders: [MentionCandidate], limit: Int = limit) -> [MentionCandidate] {
        let tally = senders.enumerated().reduce(into: [String: (candidate: MentionCandidate, count: Int, last: Int)]()) { tally, entry in
            let previous = tally[entry.element.id]
            tally[entry.element.id] = (previous?.candidate ?? entry.element, (previous?.count ?? 0) + 1, entry.offset)
        }
        return tally.values
            .sorted { $0.count != $1.count ? $0.count > $1.count : $0.last > $1.last }
            .prefix(limit)
            .map(\.candidate)
    }

    /// Ce qui s'écrit au curseur : « @pseudo » suivi d'une espace, précédé
    /// d'une espace si le caractère d'avant n'en est pas une.
    static func insertion(username: String, after previous: Character?) -> String {
        let lead = previous.map { $0.isWhitespace ? "" : " " } ?? ""
        return "\(lead)@\(username) "
    }

    /// Le caractère juste avant le curseur (`caret`, en positions de `Character`).
    static func character(before caret: Int?, in text: String) -> Character? {
        let position = min(max(caret ?? text.count, 0), text.count)
        guard position > 0 else { return nil }
        return text[text.index(text.startIndex, offsetBy: position - 1)]
    }
}

/// Ce que l'hôte remet au (@) pour son appui long : la liste, lue à
/// l'ouverture du menu, et ce que fait le choix.
struct ComposerMostActiveMentions {
    let load: () -> [MentionCandidate]
    let pick: (MentionCandidate) -> Void
}

/// Les entrées du menu. Une vue à part : son corps — donc le décompte — ne
/// s'évalue qu'à l'ouverture du menu, jamais à chaque frappe.
struct ComposerMostActiveMenuItems: View {
    let mentions: ComposerMostActiveMentions

    var body: some View {
        ForEach(mentions.load(), id: \.id) { candidate in
            Button {
                HapticFeedback.light()
                mentions.pick(candidate)
            } label: {
                Label {
                    Text(candidate.displayName)
                    Text("@\(candidate.username)")
                } icon: {
                    Image(systemName: "person.crop.circle")
                }
            }
        }
    }
}

/// VoiceOver atteint chaque membre par une action nommée « Mentionner … ».
struct ComposerMostActiveAccessibility: ViewModifier {
    let mentions: ComposerMostActiveMentions?

    func body(content: Content) -> some View {
        if let mentions {
            content.accessibilityActions {
                ForEach(mentions.load(), id: \.id) { candidate in
                    Button(String(format: String(localized: "composer.mention.mostActive", defaultValue: "Mentionner %@", bundle: .main),
                                  candidate.displayName)) { mentions.pick(candidate) }
                }
            }
        } else {
            content
        }
    }
}
