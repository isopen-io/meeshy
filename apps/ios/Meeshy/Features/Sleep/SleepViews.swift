import Combine
import SwiftUI
import MeeshySDK
import MeeshyUI

/// Le sommeil d'une personne, vivant (#18740) : la valeur du cache tout de suite, puis chacun de ses changements. Un
/// état passé `expiresAt` ne sort jamais.
enum SleepLiveState {
    /// Hors de tout acteur (#17042) : `.values` demande hors du fil principal ; un maillon isolé au MainActor y
    /// piégerait l'app.
    nonisolated static func stream(
        of userId: String,
        in states: AnyPublisher<[String: SleepState], Never>
    ) -> AnyPublisher<SleepState?, Never> {
        states
            .map { @Sendable all in SleepDisplay.visible(all[userId], at: Date()) }
            .removeDuplicates()
            .eraseToAnyPublisher()
    }

    static func stream(of userId: String) -> AnyPublisher<SleepState?, Never> {
        stream(of: userId, in: SleepStateStore.shared.$states.eraseToAnyPublisher())
    }
}

/// La ligne discrète sous le titre DÉPLIÉ d'une conversation directe : « Dort depuis 23 h 40 ». Rien sans état servi,
/// rien passé `expiresAt` — la ligne s'efface d'elle-même, à la minute.
struct SleepHeaderLine: View {
    let userId: String
    @State private var state: SleepState?
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Group {
            if let state {
                TimelineView(.everyMinute) { context in
                    if let shown = SleepDisplay.visible(state, at: context.date) {
                        SleepHeaderText(state: shown, isDark: colorScheme == .dark).equatable()
                    }
                }
                .transition(.opacity)
            }
        }
        .task(id: userId) {
            state = nil
            var isFirst = true
            for await next in SleepLiveState.stream(of: userId).values {
                guard !isFirst else { state = next; isFirst = false; continue }
                let reduce = MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
                meeshyWithMotion(.rise, reduceMotion: reduce) { state = next }
            }
        }
    }
}

/// Feuille Equatable de la ligne d'en-tête : l'état et le thème, rien d'autre.
private struct SleepHeaderText: View, Equatable {
    let state: SleepState
    let isDark: Bool

    var body: some View {
        Label {
            Text(SleepWording.headline(state))
        } icon: {
            Image(systemName: SleepWording.iconName(for: state.state))
                .accessibilityHidden(true)
        }
        .labelStyle(.titleAndIcon)
        .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .medium))
        .foregroundStyle(isDark ? Color.white.opacity(MeeshyOpacity.intense) : MeeshyColors.indigo950.opacity(MeeshyOpacity.intense))
        .lineLimit(1)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("sleep.header")
    }
}

/// Le détail d'une personne (fiche d'une conversation directe, profil) : « Dort depuis 23 h 40 ». Feuille Equatable.
struct SleepDetailCard: View, Equatable {
    let state: SleepState
    let isDark: Bool

    var body: some View {
        HStack(alignment: .center, spacing: MeeshySpacing.md) {
            Image(systemName: SleepWording.iconName(for: state.state))
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(MeeshyColors.indigo400)
                .accessibilityHidden(true)
            Text(SleepWording.headline(state))
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(isDark ? Color.white : Color.primary)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(MeeshySpacing.md)
        .background(MeeshyColors.indigo400.opacity(MeeshyOpacity.subtle))
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("sleep.detail")
    }
}

/// Le détail vivant d'une personne : rien sans état, le cache tout de suite, puis chaque changement ; l'état s'efface
/// de lui-même passé `expiresAt`.
struct SleepDetailSection: View {
    let userId: String
    @State private var state: SleepState?
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Group {
            if let state {
                TimelineView(.periodic(from: .now, by: 60)) { context in
                    if let shown = SleepDisplay.visible(state, at: context.date) {
                        SleepDetailCard(state: shown, isDark: colorScheme == .dark).equatable()
                    }
                }
            }
        }
        .task(id: userId) {
            state = nil
            for await next in SleepLiveState.stream(of: userId).values {
                state = next
            }
        }
    }
}
