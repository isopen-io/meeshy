import Foundation
import MeeshySDK

// MARK: - Les mots du bloc

/// Les mots du bloc « Mode fantôme » de Confidentialité (#25125). `bundle` est un paramètre pour que le témoin
/// résolve chaque langue sans changer celle du simulateur.
///
/// Le mode fantôme ne retient aucune trace au Sang (directive porteur, #25217) : l'orientation le dit. La position,
/// elle, est coupée pour tous tant qu'aucun client ne recueille l'accord au palier du Sang (#20362) : la rangée le
/// dit, et ne promet pas ce que le serveur ne fait pas (#25213, #25222).
enum GhostModeCopy {
    static func title(bundle: Bundle = .main) -> String {
        String(localized: "settings.privacy.ghost.title", defaultValue: "Mode fantôme", bundle: bundle)
    }

    /// La réciprocité et sa limite, lisibles au repos : ce que la personne doit savoir AVANT de couper quoi que ce soit.
    static func orientation(bundle: Bundle = .main) -> String {
        String(localized: "settings.privacy.ghost.orientation", defaultValue: "Ce que vous retenez, vous ne le recevez plus des autres. Vos traces passent quand même entre vous et votre cercle de Sang.", bundle: bundle)
    }

    static func stateSummary(_ state: TraceGhostState, retained: Int, bundle: Bundle = .main) -> String {
        switch state {
        case .on:
            return String(localized: "settings.privacy.ghost.state.on", defaultValue: "Aucune trace ne part, position masquée.", bundle: bundle)
        case .off:
            return String(localized: "settings.privacy.ghost.state.off", defaultValue: "Coupe d'un geste tous les réglages ci-dessous.", bundle: bundle)
        case .partial:
            return String(localized: "settings.privacy.ghost.state.partial", defaultValue: "Partiel : \(retained) sur \(GhostModeSwitch.settingsCount).", bundle: bundle)
        }
    }

    static func locationTitle(bundle: Bundle = .main) -> String {
        String(localized: "settings.privacy.ghost.location", defaultValue: "Ma position", bundle: bundle)
    }

    static func locationSummary(bundle: Bundle = .main) -> String {
        String(localized: "settings.privacy.ghost.location.summary", defaultValue: "Coupée, personne ne la voit, cercle de Sang compris.", bundle: bundle)
    }

    static func title(for kind: TraceKind, bundle: Bundle = .main) -> String {
        switch kind {
        case .delivery:
            return String(localized: "settings.privacy.ghost.delivery", defaultValue: "Accusés de remise", bundle: bundle)
        case .read:
            return String(localized: "settings.privacy.read_receipts", defaultValue: "Accusés de lecture", bundle: bundle)
        case .storyView:
            return String(localized: "settings.privacy.ghost.story_views", defaultValue: "Vues de stories", bundle: bundle)
        case .conversationPresence:
            return String(localized: "settings.privacy.ghost.conversation_presence", defaultValue: "Présence dans la conversation", bundle: bundle)
        case .activity:
            return String(localized: "settings.privacy.typing_indicator", defaultValue: "Indicateur de frappe", bundle: bundle)
        case .mediaConsumption:
            return String(localized: "settings.privacy.ghost.media_consumption", defaultValue: "Médias consultés", bundle: bundle)
        }
    }

    /// Une phrase au repos pour les réglages NOUVEAUX seulement : les accusés de lecture gardent leur (i), et
    /// l'indicateur de frappe dit déjà ce qu'il est.
    static func summary(for kind: TraceKind, bundle: Bundle = .main) -> String? {
        switch kind {
        case .delivery:
            return String(localized: "settings.privacy.ghost.delivery.summary", defaultValue: "Dit que le message vous est parvenu.", bundle: bundle)
        case .storyView:
            return String(localized: "settings.privacy.ghost.story_views.summary", defaultValue: "L'auteur voit que vous avez regardé sa story.", bundle: bundle)
        case .conversationPresence:
            return String(localized: "settings.privacy.ghost.conversation_presence.summary", defaultValue: "Dit que vous avez la conversation à l'écran.", bundle: bundle)
        case .mediaConsumption:
            return String(localized: "settings.privacy.ghost.media_consumption.summary", defaultValue: "Dit ce que vous avez écouté, regardé ou ouvert.", bundle: bundle)
        case .read, .activity:
            return nil
        }
    }

    static func icon(for kind: TraceKind) -> String {
        switch kind {
        case .delivery: return "checkmark.circle.fill"
        case .read: return "checkmark.message.fill"
        case .storyView: return "circle.dashed"
        case .conversationPresence: return "eye.fill"
        case .activity: return "ellipsis.bubble.fill"
        case .mediaConsumption: return "play.rectangle.fill"
        }
    }
}
