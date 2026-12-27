import Foundation

/// **La marque d'une suite de messages (lois 3 et 4, #26433).** Une suite est le groupe de messages consécutifs d'une
/// même personne ; elle porte UNE marque. Miroir de `packages/shared/utils/translation-suite.ts`, qui fait foi (vecteurs
/// `translation-suite.vectors.json`).
///
/// Le porteur est le dernier membre qui a une action, demandes comprises. Ce que devient une demande passe avant son
/// action, quel que soit le membre qui l'a faite : ce qui court (avec son étape et sa mesure), puis ce qui attend le
/// réseau, puis l'échec à retenter ; à état égal, le membre le plus proche du pied. La marque parle de ce membre, et
/// n'agit que sur lui quand ce n'est pas le porteur. L'hôte remet `.none` pour un message protégé, voilé ou supprimé.
public enum TranslationSuite {

    public struct Member: Equatable, Sendable {
        public let id: String
        public let action: TranslationAction

        public init(id: String, action: TranslationAction) {
            self.id = id
            self.action = action
        }
    }

    public struct Mark: Equatable, Sendable {
        public let bearer: String
        /// Le membre dont la marque parle : lui seul se relance et s'explique quand ce n'est pas le porteur.
        public let about: String
        public let action: TranslationAction
    }

    /// Ce qui se dit avant l'action du porteur, dans cet ordre.
    private static let saidFirst: [TranslationAction.State] = [.pending, .waiting, .failed]

    /// - Parameter members: les membres dans l'ordre du fil.
    public static func mark(of members: [Member]) -> Mark? {
        let shown = members.filter { $0.action != .none }
        guard let bearer = shown.last else { return nil }
        let about = saidFirst.compactMap { said in shown.last(where: { state(of: $0) == said }) }.first ?? bearer
        return Mark(bearer: bearer.id, about: about.id, action: about.action)
    }

    /// Ce membre suit-il le toucher de la marque ? Chacun prend la version que sa PROPRE action propose ; l'original se
    /// rend à qui est traduit, et retire le choix de qui n'a pas abouti. Un message que le lecteur sait lire ne bouge pas.
    /// - Parameter tapped: la langue demandée ; `nil` : « Voir l'original ».
    public static func follows(_ action: TranslationAction, isChosen: Bool, tapped: String?) -> Bool {
        switch action {
        case .none:
            return false
        case .showOriginal:
            return tapped == nil
        case .translate(let language, _, _, _):
            return tapped.map { MeeshyUser.isSameLanguage(language, $0) } ?? isChosen
        }
    }

    private static func state(of member: Member) -> TranslationAction.State? {
        guard case .translate(_, let state, _, _) = member.action else { return nil }
        return state
    }
}
