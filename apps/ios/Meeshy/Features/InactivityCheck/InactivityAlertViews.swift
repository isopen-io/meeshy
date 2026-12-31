import Combine
import SwiftUI
import MeeshySDK
import MeeshyUI

/// Le glyphe « sans activité » d'une personne (#18738) — feuille Equatable : elle ne reçoit que l'état servi. Pas
/// d'alerte : la vue n'existe alors pas. Sa taille vient de la loi des badges projetée sur l'EMPREINTE de l'avatar qui
/// le porte (`AvatarBadgeLayout`, #22622), ou de son plafond hors d'un avatar (`.legend`) ; sous le seuil de la loi il
/// ne se dessine pas, et reste DIT à VoiceOver.
struct InactivityAlertGlyph: View, Equatable {
    let state: InactivityAlertState
    let layout: AvatarBadgeLayout

    var body: some View {
        AvatarCornerDisc(layout: layout) {
            Image(systemName: "person.fill.questionmark")
                .resizable()
                .scaledToFit()
                .foregroundStyle(MeeshyColors.error)
        }
        .accessibilityElement()
        .accessibilityLabel(InactivityCheckWording.spoken(state))
    }
}

/// L'alerte d'une personne, vivante : la valeur du cache tout de suite, puis chacun de ses changements.
enum InactivityAlertLiveState {
    /// Hors de tout acteur : `.values` demande hors du fil principal ; un maillon isolé au MainActor y piégerait l'app.
    nonisolated static func stream(
        of userId: String,
        in states: AnyPublisher<[String: InactivityAlertState], Never>
    ) -> AnyPublisher<InactivityAlertState?, Never> {
        states
            .map { @Sendable all in all[userId].flatMap { $0.isExpired(at: Date()) ? nil : $0 } }
            .removeDuplicates()
            .eraseToAnyPublisher()
    }

    static func stream(of userId: String) -> AnyPublisher<InactivityAlertState?, Never> {
        stream(of: userId, in: InactivityAlertStateStore.shared.$states.eraseToAnyPublisher())
    }
}

/// Le glyphe posé au coin haut, côté fin, de l'EMPREINTE d'un avatar d'en-tête (la batterie tient le haut côté début,
/// l'injoignable le bas côté début), au débord que la loi des badges donne : rien quand la personne va bien.
struct AvatarInactivityOverlay: ViewModifier {
    let userId: String?
    let avatarSize: CGFloat
    /// Ce que le contour de l'avatar peint : le badge se pose au-delà (#20532).
    var outerRadius: CGFloat? = nil

    func body(content: Content) -> some View {
        content.overlay {
            if let userId, !userId.isEmpty {
                InactivityLiveGlyph(userId: userId, avatarSize: avatarSize)
                    .avatarBadge(in: .topTrailing, of: AvatarBadgeLayout(footprint: avatarSize, outerRadius: outerRadius))
                    .allowsHitTesting(false)
            }
        }
    }
}

private struct InactivityLiveGlyph: View {
    let userId: String
    let avatarSize: CGFloat
    @State private var state: InactivityAlertState?
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    var body: some View {
        Group {
            if let state {
                InactivityAlertGlyph(state: state, layout: AvatarBadgeLayout(footprint: avatarSize)).equatable()
                    .meeshyPopTransition()
            }
        }
        .task(id: userId) {
            state = nil
            var isFirst = true
            for await next in InactivityAlertLiveState.stream(of: userId).values {
                guard !isFirst else { state = next; isFirst = false; continue }
                let reduce = MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
                meeshyWithMotion(.morph, reduceMotion: reduce) { state = next }
            }
        }
    }
}

/// Le détail d'une personne (fiche d'une conversation directe, profil) : « Aucune activité depuis 8:00 », la dernière
/// batterie et l'accès à la dernière position, seulement s'ils sont servis. Feuille Equatable.
struct InactivityAlertDetailCard: View, Equatable {
    let state: InactivityAlertState
    let now: Date
    let isDark: Bool

    var body: some View {
        HStack(alignment: .top, spacing: MeeshySpacing.md) {
            InactivityAlertGlyph(state: state, layout: .legend).equatable()
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                Text(InactivityCheckWording.headline(state, now: now))
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(isDark ? Color.white : Color.primary)
                if let battery = InactivityCheckWording.battery(state) {
                    Text(battery)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
                if let url = InactivityCheckWording.mapsURL(for: state) {
                    Link(destination: url) {
                        Label(InactivityCheckWording.lastPosition, systemImage: "map")
                            .font(.footnote.weight(.semibold))
                            .frame(minHeight: MeeshyControlSize.tapTarget, alignment: .leading)
                            .contentShape(Rectangle())
                    }
                    .foregroundStyle(MeeshyColors.error)
                    .accessibilityIdentifier("inactivity.detail.position")
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(MeeshySpacing.md)
        .background(MeeshyColors.error.opacity(MeeshyOpacity.subtle))
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("inactivity.detail")
    }
}

/// Le détail vivant d'une personne : rien quand elle va bien, le cache tout de suite, puis chaque changement. Le libellé
/// de l'heure se rafraîchit chaque minute (le jour s'y ajoute passé minuit).
struct InactivityAlertDetailSection: View {
    let userId: String
    @State private var state: InactivityAlertState?
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Group {
            if let state {
                TimelineView(.periodic(from: .now, by: 60)) { context in
                    InactivityAlertDetailCard(state: state, now: context.date, isDark: colorScheme == .dark).equatable()
                }
            }
        }
        .task(id: userId) {
            state = nil
            for await next in InactivityAlertLiveState.stream(of: userId).values {
                state = next
            }
        }
    }
}
