import Combine
import SwiftUI
import MeeshySDK
import MeeshyUI

/// Les pas du jour d'une personne, vivants (#18750) : la valeur du cache tout de suite, puis chacun de ses changements.
/// Rien ne sort sans état, passé `expiresAt`, ni quand son jour n'est plus « aujourd'hui » chez elle.
enum DailyActivityLiveState {
    /// Hors de tout acteur : `.values` demande hors du fil principal ; un maillon isolé au MainActor y piégerait l'app.
    nonisolated static func stream(
        of userId: String,
        in states: AnyPublisher<[String: DailyActivityState], Never>
    ) -> AnyPublisher<DailyActivityState?, Never> {
        states
            .map { @Sendable all in DailyActivityDisplay.visible(all[userId], at: Date()) }
            .removeDuplicates()
            .eraseToAnyPublisher()
    }

    static func stream(of userId: String) -> AnyPublisher<DailyActivityState?, Never> {
        stream(of: userId, in: DailyActivityStateStore.shared.$states.eraseToAnyPublisher())
    }
}

/// La ligne discrète sous le titre DÉPLIÉ d'une conversation directe : « 6 400 pas · 4,2 km aujourd'hui ». Aucun geste,
/// aucune action : la ligne se lit, se relit à la minute et s'efface d'elle-même.
struct DailyActivityHeaderLine: View {
    let userId: String
    let name: String?
    @State private var state: DailyActivityState?
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Group {
            if let state {
                TimelineView(.everyMinute) { context in
                    if let shown = DailyActivityDisplay.visible(state, at: context.date) {
                        DailyActivityHeaderText(text: DailyActivityWording.headline(shown),
                                                spoken: DailyActivityWording.accessibility(shown, name: name),
                                                isDark: colorScheme == .dark).equatable()
                    }
                }
            }
        }
        .task(id: userId) {
            state = nil
            for await next in DailyActivityLiveState.stream(of: userId).values {
                state = next
            }
        }
    }
}

/// Feuille Equatable de la ligne d'en-tête : le texte déjà composé, sa voix et le thème, rien d'autre.
private struct DailyActivityHeaderText: View, Equatable {
    let text: String
    let spoken: String
    let isDark: Bool

    var body: some View {
        Label {
            Text(text)
        } icon: {
            Image(systemName: DailyActivityWording.iconName)
                .foregroundStyle(MeeshyColors.success)
                .accessibilityHidden(true)
        }
        .labelStyle(.titleAndIcon)
        .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
        .foregroundStyle(isDark ? Color.white.opacity(MeeshyOpacity.intense) : MeeshyColors.indigo950.opacity(MeeshyOpacity.intense))
        .lineLimit(1)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spoken)
        .accessibilityIdentifier("dailyActivity.header")
    }
}

/// Le détail d'une personne (fiche d'une conversation directe, profil). Feuille Equatable.
struct DailyActivityDetailCard: View, Equatable {
    let text: String
    let spoken: String
    let isDark: Bool

    var body: some View {
        HStack(alignment: .center, spacing: MeeshySpacing.md) {
            Image(systemName: DailyActivityWording.iconName)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(MeeshyColors.success)
                .accessibilityHidden(true)
            Text(text)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(isDark ? Color.white : Color.primary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(MeeshySpacing.md)
        .background(MeeshyColors.success.opacity(MeeshyOpacity.subtle))
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spoken)
        .accessibilityIdentifier("dailyActivity.detail")
    }
}

/// Le détail vivant d'une personne : rien sans état, le cache tout de suite, puis chaque changement.
struct DailyActivityDetailSection: View {
    let userId: String
    let name: String?
    @State private var state: DailyActivityState?
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Group {
            if let state {
                TimelineView(.periodic(from: .now, by: 60)) { context in
                    if let shown = DailyActivityDisplay.visible(state, at: context.date) {
                        DailyActivityDetailCard(text: DailyActivityWording.headline(shown),
                                                spoken: DailyActivityWording.accessibility(shown, name: name),
                                                isDark: colorScheme == .dark).equatable()
                    }
                }
            }
        }
        .task(id: userId) {
            state = nil
            for await next in DailyActivityLiveState.stream(of: userId).values {
                state = next
            }
        }
    }
}
