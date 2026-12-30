import Combine
import SwiftUI
import MeeshySDK
import MeeshyUI

/// Le glyphe « en appel » d'une personne (#18753) — feuille Equatable : l'état servi et l'instant, rien d'autre. Hors
/// appel la vue n'existe pas. Jamais d'interlocuteur. Sa taille vient de la loi des badges projetée sur l'EMPREINTE
/// de l'avatar qui le porte (`AvatarBadgeLayout`, #22622), ou de son plafond hors d'un avatar (`.legend`) ; sous le
/// seuil de la loi il ne se dessine pas, et reste DIT à VoiceOver.
struct PhoneCallGlyph: View, Equatable {
    let state: PhoneCallState
    let layout: AvatarBadgeLayout
    let now: Date

    var body: some View {
        AvatarCornerDisc(layout: layout) {
            Image(systemName: PhoneCallWording.stateIconName)
                .resizable()
                .scaledToFit()
                .foregroundStyle(MeeshyColors.success)
        }
        .accessibilityElement()
        .accessibilityLabel(PhoneCallWording.headline(state, now: now))
    }
}

/// L'état d'une personne, vivant : la valeur du cache tout de suite, puis chacun de ses changements.
enum PhoneCallLiveState {
    /// Hors de tout acteur (#17042) : `.values` demande hors du fil principal ; un maillon isolé au MainActor y
    /// piégerait l'app.
    nonisolated static func stream(
        of userId: String,
        in states: AnyPublisher<[String: PhoneCallState], Never>
    ) -> AnyPublisher<PhoneCallState?, Never> {
        states
            .map { @Sendable all in all[userId].flatMap { $0.isExpired(at: Date()) ? nil : $0 } }
            .removeDuplicates()
            .eraseToAnyPublisher()
    }

    static func stream(of userId: String) -> AnyPublisher<PhoneCallState?, Never> {
        stream(of: userId, in: PhoneCallStateStore.shared.$states.eraseToAnyPublisher())
    }
}

/// Le glyphe posé au coin bas, côté fin, de l'EMPREINTE d'un avatar d'en-tête (la batterie tient le haut côté début,
/// l'injoignable le bas côté début, l'inactivité le haut côté fin), au débord que la loi des badges donne, en élément
/// à part pour que l'avatar garde son libellé. Il disparaît de lui-même à `expiresAt`, même sans `phone-call:ended`.
struct AvatarPhoneCallOverlay: ViewModifier {
    let userId: String?
    let avatarSize: CGFloat
    /// Ce que le contour de l'avatar peint : le badge se pose au-delà (#20532).
    var outerRadius: CGFloat? = nil

    func body(content: Content) -> some View {
        content.overlay {
            if let userId, !userId.isEmpty {
                PhoneCallLiveGlyph(userId: userId, avatarSize: avatarSize)
                    .avatarBadge(in: .bottomTrailing, of: AvatarBadgeLayout(footprint: avatarSize, outerRadius: outerRadius))
                    .allowsHitTesting(false)
            }
        }
    }
}

private struct PhoneCallLiveGlyph: View {
    let userId: String
    let avatarSize: CGFloat
    @State private var state: PhoneCallState?

    var body: some View {
        Group {
            if let state {
                TimelineView(.periodic(from: .now, by: 60)) { context in
                    if !state.isExpired(at: context.date) {
                        PhoneCallGlyph(state: state, layout: AvatarBadgeLayout(footprint: avatarSize),
                                       now: context.date).equatable()
                    }
                }
            }
        }
        .task(id: userId) {
            state = nil
            for await next in PhoneCallLiveState.stream(of: userId).values {
                state = next
            }
        }
    }
}

/// Le détail d'une personne (fiche d'une conversation directe, profil) : « En appel depuis 12 min ». Feuille Equatable.
struct PhoneCallDetailCard: View, Equatable {
    let state: PhoneCallState
    let now: Date
    let isDark: Bool

    var body: some View {
        HStack(alignment: .center, spacing: MeeshySpacing.md) {
            PhoneCallGlyph(state: state, layout: .legend, now: now).equatable()
                .accessibilityHidden(true)
            Text(PhoneCallWording.headline(state, now: now))
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(isDark ? Color.white : Color.primary)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(MeeshySpacing.md)
        .background(MeeshyColors.success.opacity(MeeshyOpacity.subtle))
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("phoneCall.detail")
    }
}

/// Le détail vivant d'une personne : rien hors appel, le cache tout de suite, puis chaque changement. Le libellé se
/// rafraîchit chaque minute, et l'état s'efface de lui-même passé `expiresAt`.
struct PhoneCallDetailSection: View {
    let userId: String
    @State private var state: PhoneCallState?
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Group {
            if let state {
                TimelineView(.periodic(from: .now, by: 60)) { context in
                    if !state.isExpired(at: context.date) {
                        PhoneCallDetailCard(state: state, now: context.date, isDark: colorScheme == .dark).equatable()
                    }
                }
            }
        }
        .task(id: userId) {
            state = nil
            for await next in PhoneCallLiveState.stream(of: userId).values {
                state = next
            }
        }
    }
}
