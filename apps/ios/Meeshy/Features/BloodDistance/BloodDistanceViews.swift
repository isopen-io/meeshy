import Combine
import SwiftUI
import MeeshySDK
import MeeshyUI

/// La distance d'un Sang, vivante (#18752) : la valeur du cache tout de suite, puis chacun de ses changements. Un état
/// passé `expiresAt` ne sort jamais.
enum BloodDistanceLiveState {
    /// Hors de tout acteur (#17042) : `.values` demande hors du fil principal ; un maillon isolé au MainActor y
    /// piégerait l'app.
    nonisolated static func stream(
        of userId: String,
        in states: AnyPublisher<[String: BloodDistanceState], Never>
    ) -> AnyPublisher<BloodDistanceState?, Never> {
        states
            .map { @Sendable all in BloodDistanceDisplay.visible(all[userId], at: Date()) }
            .removeDuplicates()
            .eraseToAnyPublisher()
    }

    static func stream(of userId: String) -> AnyPublisher<BloodDistanceState?, Never> {
        stream(of: userId, in: BloodDistanceStateStore.shared.$states.eraseToAnyPublisher())
    }
}

/// La ligne discrète sous le titre DÉPLIÉ d'une conversation directe, à côté de l'heure locale et du mode : « (flèche) 3,2 km ».
/// Rien sans distance servie, rien passé `expiresAt` — la ligne se relit à la minute et s'efface d'elle-même.
struct BloodDistanceHeaderLine: View {
    let userId: String
    let name: String
    @State private var state: BloodDistanceState?
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Group {
            if let state {
                TimelineView(.everyMinute) { context in
                    if let shown = BloodDistanceDisplay.visible(state, at: context.date) {
                        BloodDistanceHeaderText(text: BloodDistanceWording.figure(shown.distance),
                                                accessibilityText: BloodDistanceWording.accessibilityLabel(shown.distance, name: name),
                                                isDark: colorScheme == .dark).equatable()
                    }
                }
                .transition(.opacity)
            }
        }
        .task(id: userId) {
            state = nil
            var isFirst = true
            for await next in BloodDistanceLiveState.stream(of: userId).values {
                guard !isFirst else { state = next; isFirst = false; continue }
                let reduce = MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
                meeshyWithMotion(.rise, reduceMotion: reduce) { state = next }
            }
        }
    }
}

/// Feuille Equatable de la ligne d'en-tête : le texte déjà composé, son libellé VoiceOver et le thème, rien d'autre.
private struct BloodDistanceHeaderText: View, Equatable {
    let text: String
    let accessibilityText: String
    let isDark: Bool

    var body: some View {
        Label {
            Text(text)
        } icon: {
            Image(systemName: BloodDistanceWording.iconName)
                .accessibilityHidden(true)
        }
        .labelStyle(.titleAndIcon)
        .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .medium))
        .foregroundStyle(isDark ? Color.white.opacity(MeeshyOpacity.intense) : MeeshyColors.indigo950.opacity(MeeshyOpacity.intense))
        .lineLimit(1)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilityText)
        .accessibilityIdentifier("bloodDistance.header")
    }
}

/// Le détail d'une personne (fiche d'une conversation directe, profil) : « (flèche) 3,2 km ». Feuille Equatable.
struct BloodDistanceDetailCard: View, Equatable {
    let text: String
    let accessibilityText: String
    let isDark: Bool

    var body: some View {
        HStack(alignment: .center, spacing: MeeshySpacing.md) {
            Image(systemName: BloodDistanceWording.iconName)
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
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilityText)
        .accessibilityIdentifier("bloodDistance.detail")
    }
}

/// Le détail vivant d'une personne : rien sans distance, le cache tout de suite, puis chaque changement ; l'état
/// s'efface de lui-même passé `expiresAt`.
struct BloodDistanceDetailSection: View {
    let userId: String
    let name: String
    @State private var state: BloodDistanceState?
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Group {
            if let state {
                TimelineView(.periodic(from: .now, by: 60)) { context in
                    if let shown = BloodDistanceDisplay.visible(state, at: context.date) {
                        BloodDistanceDetailCard(text: BloodDistanceWording.figure(shown.distance),
                                                accessibilityText: BloodDistanceWording.accessibilityLabel(shown.distance, name: name),
                                                isDark: colorScheme == .dark).equatable()
                    }
                }
            }
        }
        .task(id: userId) {
            state = nil
            for await next in BloodDistanceLiveState.stream(of: userId).values {
                state = next
            }
        }
    }
}
