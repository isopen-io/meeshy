import Foundation

/// **La marque d'une suite de messages (lois 3 et 4, #26433).** Une suite est le groupe de messages consécutifs d'une
/// même personne ; elle porte UNE marque. Miroir de `packages/shared/utils/translation-suite.ts`, qui fait foi (vecteurs
/// `translation-suite.vectors.json`).
///
/// Le porteur est le dernier membre qui a une action, demandes comprises. La marque dit la sienne, sauf quand un autre
/// membre a échoué et que rien ne court ni n'attend le réseau dans la suite : elle dit alors « Réessayer », parle de ce
/// membre et ne relance que lui. L'hôte remet `.none` pour un message protégé, voilé ou supprimé.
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

    /// - Parameter members: les membres dans l'ordre du fil.
    public static func mark(of members: [Member]) -> Mark? {
        let shown = members.filter { $0.action != .none }
        guard let bearer = shown.last else { return nil }
        let isUnderWay = shown.contains { state(of: $0) == .pending || state(of: $0) == .waiting }
        let failed = isUnderWay ? nil : shown.last(where: { state(of: $0) == .failed })
        let about = failed ?? bearer
        return Mark(bearer: bearer.id, about: about.id, action: about.action)
    }

    /// Ce membre suit-il le toucher de la marque ? Chacun prend la version que sa PROPRE action propose ; l'original se
    /// rend à qui est traduit, et retire le choix de qui attend encore. Un message que le lecteur sait lire ne bouge pas.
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
