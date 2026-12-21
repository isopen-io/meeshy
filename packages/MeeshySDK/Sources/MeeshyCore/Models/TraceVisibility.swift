import Foundation

// MARK: - Les six traces

/// Les six traces du mode fantôme (#25120). Miroir de `TRACE_KINDS` (`packages/shared/utils/trace-visibility.ts`),
/// prouvé par `TraceVisibilityVectorTests` sur la table `packages/shared/fixtures/trace-visibility.vectors.json`.
/// La loi décide ce qui est SERVI à un autre, jamais ce qui est enregistré.
public enum TraceKind: String, CaseIterable, Codable, Sendable {
    case delivery
    case read
    case storyView
    case conversationPresence
    case activity
    case mediaConsumption

    /// La clé `privacy` qui porte le réglage de cette trace.
    public var preferenceKey: String {
        switch self {
        case .delivery: return "showDeliveryReceipts"
        case .read: return "showReadReceipts"
        case .storyView: return "showStoryViews"
        case .conversationPresence: return "showConversationPresence"
        case .activity: return "showTypingIndicator"
        case .mediaConsumption: return "showMediaConsumption"
        }
    }
}

/// L'état de l'interrupteur « Mode fantôme » : toutes les traces retenues, aucune, ou une partie.
public enum TraceGhostState: String, Sendable, Equatable {
    case on
    case off
    case partial
}

// MARK: - La réciprocité

public enum TraceVisibility {
    /// `visible ⇔ soi ∨ Sang ∨ (lecteur partage ∧ (sujet partage ∨ divulgué))`. Qui se cache ne voit pas, et se
    /// cacher n'est pas s'aveugler soi-même.
    ///
    /// `bloodBond` : le lecteur et le sujet sont du même cercle de Sang. Le mode fantôme ne s'y applique pas, dans
    /// aucun des deux sens (#25217) : qui ne veut pas être lu de si près ne rejoint pas de cercle de Sang.
    public static func isVisible(
        isSelf: Bool, bloodBond: Bool, viewerShares: Bool, subjectShares: Bool, disclosed: Bool
    ) -> Bool {
        isSelf || bloodBond || (viewerShares && (subjectShares || disclosed))
    }
}

// MARK: - Les réglages

extension PrivacyPreferences {

    /// Ce compte partage-t-il cette trace ? Une clé nouvelle absente hérite : la remise suit la lecture, la présence
    /// en conversation suit le statut en ligne, la consommation suit la lecture EFFECTIVE. La lecture exige la remise.
    public func sharesTrace(_ kind: TraceKind) -> Bool {
        switch kind {
        case .delivery: return sharesDelivery
        case .read: return sharesRead
        case .storyView: return showStoryViews ?? true
        case .conversationPresence: return showConversationPresence ?? showOnlineStatus
        case .activity: return showTypingIndicator
        case .mediaConsumption: return showMediaConsumption ?? sharesRead
        }
    }

    /// Les traces retenues, dans l'ordre de la loi.
    public var retainedTraces: [TraceKind] {
        TraceKind.allCases.filter { !sharesTrace($0) }
    }

    /// Lu sur l'EFFET, héritages compris, jamais sur les clés.
    public var traceGhostState: TraceGhostState {
        let retained = retainedTraces.count
        if retained == TraceKind.allCases.count { return .on }
        return retained == 0 ? .off : .partial
    }

    /// Règle UNE trace. Rallumer la lecture rallume la remise quand elle était retenue : la loi l'exige, et un réglage
    /// qu'on allume sans qu'il s'allume n'a pas d'effet.
    public mutating func setSharesTrace(_ shares: Bool, for kind: TraceKind) {
        let needsDelivery = kind == .read && shares && !sharesDelivery
        assign(shares, to: kind)
        if needsDelivery { showDeliveryReceipts = true }
    }

    /// L'interrupteur « Mode fantôme », volet traces. Éteindre rend la présence en conversation au statut en ligne,
    /// que l'interrupteur ne touche pas (#25149) : l'écrire ouverte rouvrirait ce que la personne avait fermé.
    public mutating func setTraceGhost(_ on: Bool) {
        TraceKind.allCases.forEach { assign(!on, to: $0) }
        showConversationPresence = !on && showOnlineStatus
    }

    private var sharesDelivery: Bool { showDeliveryReceipts ?? showReadReceipts }

    private var sharesRead: Bool { showReadReceipts && sharesDelivery }

    private mutating func assign(_ shares: Bool, to kind: TraceKind) {
        switch kind {
        case .delivery: showDeliveryReceipts = shares
        case .read: showReadReceipts = shares
        case .storyView: showStoryViews = shares
        case .conversationPresence: showConversationPresence = shares
        case .activity: showTypingIndicator = shares
        case .mediaConsumption: showMediaConsumption = shares
        }
    }
}
