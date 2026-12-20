import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Ce que la fiche ne reçoit pas

/// Ce que la fiche « Qui a vu » ne REÇOIT pas, parce que celui qui la lit retient la même trace — la réciprocité du
/// mode fantôme (#25120). La fiche reste offerte (décision porteur, #25170) : là où elle aurait montré
/// un compteur ou une liste, elle dit la cause.
///
/// Deux sources, réunies : ce que le serveur déclare avoir tu (`ReadStatusData.withheldForViewer`) et le réglage
/// local, qui peut être en avance d'une synchronisation. Fermé : retenue d'un côté ou de l'autre, aucun compteur —
/// un compte servi sous retenue n'est pas une mesure de la conversation, et le peindre dirait « personne d'autre ».
///
/// Le cercle de Sang fait exception (#25217) : le mode fantôme ne s'y applique pas, donc le serveur continue de
/// servir ses lignes sous la retenue qu'il déclare. La fiche les montre AVEC la cause, et ne décide jamais elle-même
/// qui est du Sang.
struct MessageViewsWithholding: Equatable {
    /// Ce que le serveur déclare avoir tu à ce lecteur.
    let served: Set<TraceKind>
    /// Ce que le réglage local retient.
    let local: Set<TraceKind>

    var traces: Set<TraceKind> { served.union(local) }

    static let none = MessageViewsWithholding(served: [], local: [])

    init(served: Set<TraceKind>, local: Set<TraceKind>) {
        self.served = served
        self.local = local
    }

    init(served: [String]?, privacy: PrivacyPreferences) {
        self.init(
            served: Set((served ?? []).compactMap(TraceKind.init(rawValue:))),
            local: Set(privacy.retainedTraces)
        )
    }

    /// Les traces dont la retenue tait cet onglet. « Pas vu » se déduit de la remise ; lire prouve qu'on a reçu.
    private static func silencers(of filter: MessageViewsFilter) -> Set<TraceKind> {
        switch filter {
        case .sent: return []
        case .delivered, .notSeen: return [.delivery]
        case .read: return [.read, .delivery]
        case .listened, .watched, .opened: return [.mediaConsumption]
        }
    }

    /// Cet onglet est-il tu PAR LE SERVEUR ? Ce qu'il sert alors est ce que la loi laisse passer malgré la retenue :
    /// le cercle de Sang. Tant que seul le réglage local retient, la réponse à l'écran précède le réglage et porte
    /// encore tout le monde : rien ne s'en montre.
    func isServedUnderWithholding(_ filter: MessageViewsFilter) -> Bool {
        !served.isDisjoint(with: Self.silencers(of: filter))
    }

    /// Les lignes du cercle de Sang d'un onglet tu ; aucune pour un onglet qui parle, sa propre liste les porte.
    func bloodCircle(of filter: MessageViewsFilter, in status: ReadStatusData?) -> [MessageViewsEntry] {
        guard isServedUnderWithholding(filter), let status else { return [] }
        return status.entries(of: filter)
    }

    /// La trace dont la retenue tait cet onglet. « Pas vu » se déduit de la remise et se tait avec elle ; lire
    /// prouve qu'on a reçu, donc « Lu » se tait aussi sous la seule retenue de la remise. « Envoyé » ne dit rien
    /// d'autrui : il ne se tait jamais.
    func cause(of filter: MessageViewsFilter) -> TraceKind? {
        switch filter {
        case .sent:
            return nil
        case .delivered, .notSeen:
            return traces.contains(.delivery) ? .delivery : nil
        case .read:
            return traces.isDisjoint(with: [.read, .delivery]) ? nil : .read
        case .listened, .watched, .opened:
            return traces.contains(.mediaConsumption) ? .mediaConsumption : nil
        }
    }

    static func explanation(for trace: TraceKind, bundle: Bundle = .main) -> String {
        switch trace {
        case .delivery:
            return String(localized: "message-detail.views.withheld.delivery", defaultValue: "Vous n'envoyez pas vos accusés de remise : ceux des autres ne vous parviennent pas.", bundle: bundle)
        case .mediaConsumption:
            return String(localized: "message-detail.views.withheld.media", defaultValue: "Vous ne montrez pas ce que vous consultez : ce que les autres consultent ne vous parvient pas.", bundle: bundle)
        case .read, .storyView, .conversationPresence, .activity:
            return String(localized: "message-detail.views.withheld.read", defaultValue: "Vous n'envoyez pas vos accusés de lecture : ceux des autres ne vous parviennent pas.", bundle: bundle)
        }
    }

    static func bloodCircleTitle(bundle: Bundle = .main) -> String {
        String(localized: "message-detail.views.withheld.blood-circle", defaultValue: "Dans votre cercle de Sang", bundle: bundle)
    }

    static func settingsAction(bundle: Bundle = .main) -> String {
        String(localized: "message-detail.views.withheld.settings", defaultValue: "Régler dans Confidentialité", bundle: bundle)
    }
}

// MARK: - Une ligne nominative

/// Une ligne nominative de la fiche, quelle que soit sa liste d'origine.
struct MessageViewsEntry: Equatable, Identifiable {
    let participantId: String
    let displayName: String
    let avatarURL: String?
    let date: Date?

    var id: String { participantId }
}

extension ReadStatusData {
    /// Les lignes nominatives d'un onglet d'accusés ; les onglets de consommation lisent les pièces jointes.
    func entries(of filter: MessageViewsFilter) -> [MessageViewsEntry] {
        switch filter {
        case .delivered:
            return receivedBy.map { MessageViewsEntry(participantId: $0.participantId, displayName: $0.displayName, avatarURL: $0.avatarURL, date: $0.receivedAt) }
        case .read:
            return readBy.map { MessageViewsEntry(participantId: $0.participantId, displayName: $0.displayName, avatarURL: $0.avatarURL, date: $0.readAt) }
        case .notSeen:
            return (notSeenBy ?? []).map { MessageViewsEntry(participantId: $0.participantId, displayName: $0.displayName, avatarURL: $0.avatarURL, date: nil) }
        case .sent, .listened, .watched, .opened:
            return []
        }
    }
}

// MARK: - La cause, à la place du compteur

/// Ce qu'un onglet tu affiche : la cause, et le chemin pour la lever. Ni compteur, ni liste, ni état vide — un « 0 »
/// ou un « personne n'a lu » serait une mesure que la fiche n'a pas.
struct MessageViewsWithheldNotice: View {
    let trace: TraceKind
    let accent: Color
    let onOpenPrivacy: () -> Void

    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        VStack(spacing: MeeshySpacing.md) {
            Image(systemName: "theatermasks")
                .meeshyScaledFont(MeeshyIconSize.xxxl, weight: .light)
                .foregroundStyle(theme.textMuted.opacity(0.4))
                .accessibilityHidden(true)
            Text(MessageViewsWithholding.explanation(for: trace))
                .font(.footnote.weight(.medium))
                .foregroundStyle(theme.textMuted)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            Button(action: onOpenPrivacy) {
                Text(MessageViewsWithholding.settingsAction())
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(Color.white)
                    .padding(.horizontal, MeeshySpacing.mdPlus)
                    .padding(.vertical, MeeshySpacing.xsPlus)
                    .frame(minHeight: 44)
                    .background(Capsule().fill(accent))
            }
            .accessibilityIdentifier("messageViews.withheld.openPrivacy")
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, MeeshySpacing.xxxl)
        .padding(.horizontal, MeeshySpacing.lg)
        .accessibilityIdentifier("messageViews.withheld.\(trace.rawValue)")
    }
}
