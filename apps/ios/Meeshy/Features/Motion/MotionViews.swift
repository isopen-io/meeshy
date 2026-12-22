import Combine
import SwiftUI
import MeeshySDK
import MeeshyUI

/// Le mode de déplacement d'une personne, vivant (#18742) : la valeur du cache tout de suite, puis chacun de ses
/// changements. Un état passé `expiresAt` ne sort jamais.
enum MotionLiveState {
    /// Hors de tout acteur (#17042) : `.values` demande hors du fil principal ; un maillon isolé au MainActor y
    /// piégerait l'app.
    nonisolated static func stream(
        of userId: String,
        in states: AnyPublisher<[String: MotionState], Never>
    ) -> AnyPublisher<MotionState?, Never> {
        states
            .map { @Sendable all in MotionDisplay.visible(all[userId], at: Date()) }
            .removeDuplicates()
            .eraseToAnyPublisher()
    }

    static func stream(of userId: String) -> AnyPublisher<MotionState?, Never> {
        stream(of: userId, in: MotionStateStore.shared.$states.eraseToAnyPublisher())
    }
}

/// La ligne discrète sous le titre DÉPLIÉ d'une conversation directe : « En voiture depuis 12 min ». Rien sans état
/// servi, rien passé `expiresAt` — la ligne se relit à la minute et s'efface d'elle-même.
struct MotionHeaderLine: View {
    let userId: String
    @State private var state: MotionState?
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Group {
            if let state {
                TimelineView(.everyMinute) { context in
                    if let shown = MotionDisplay.visible(state, at: context.date) {
                        MotionHeaderText(text: MotionWording.headline(shown, now: context.date),
                                         iconName: MotionWording.iconName(for: shown.mode),
                                         isDark: colorScheme == .dark).equatable()
                    }
                }
                .transition(.opacity)
            }
        }
        .task(id: userId) {
            state = nil
            var isFirst = true
            for await next in MotionLiveState.stream(of: userId).values {
                guard !isFirst else { state = next; isFirst = false; continue }
                let reduce = MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
                meeshyWithMotion(.rise, reduceMotion: reduce) { state = next }
            }
        }
    }
}

/// Feuille Equatable de la ligne d'en-tête : le texte déjà composé, l'icône et le thème, rien d'autre.
private struct MotionHeaderText: View, Equatable {
    let text: String
    let iconName: String
    let isDark: Bool

    var body: some View {
        Label {
            Text(text)
        } icon: {
            Image(systemName: iconName)
                .accessibilityHidden(true)
        }
        .labelStyle(.titleAndIcon)
        .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .medium))
        .foregroundStyle(isDark ? Color.white.opacity(MeeshyOpacity.intense) : MeeshyColors.indigo950.opacity(MeeshyOpacity.intense))
        .lineLimit(1)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("motion.header")
    }
}

/// Le détail d'une personne (fiche d'une conversation directe, profil) : « À vélo depuis 5 min ». Feuille Equatable.
struct MotionDetailCard: View, Equatable {
    let text: String
    let iconName: String
    let isDark: Bool

    var body: some View {
        HStack(alignment: .center, spacing: MeeshySpacing.md) {
            Image(systemName: iconName)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(MeeshyColors.indigo400)
                .accessibilityHidden(true)
            Text(text)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(isDark ? Color.white : Color.primary)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(MeeshySpacing.md)
        .background(MeeshyColors.indigo400.opacity(MeeshyOpacity.subtle))
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("motion.detail")
    }
}

/// Le détail vivant d'une personne : rien sans état, le cache tout de suite, puis chaque changement ; la durée se
/// relit à la minute et l'état s'efface de lui-même passé `expiresAt`.
struct MotionDetailSection: View {
    let userId: String
    @State private var state: MotionState?
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Group {
            if let state {
                TimelineView(.periodic(from: .now, by: 60)) { context in
                    if let shown = MotionDisplay.visible(state, at: context.date) {
                        MotionDetailCard(text: MotionWording.headline(shown, now: context.date),
                                         iconName: MotionWording.iconName(for: shown.mode),
                                         isDark: colorScheme == .dark).equatable()
                    }
                }
            }
        }
        .task(id: userId) {
            state = nil
            for await next in MotionLiveState.stream(of: userId).values {
                state = next
            }
        }
    }
}
