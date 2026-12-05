import Combine
import SwiftUI
import MeeshySDK
import MeeshyUI

/// Le statut « dispo pour un appel » d'une personne, vivant (#18743) : la valeur du cache tout de suite, puis chacun de
/// ses changements. Un statut passé `until` ne sort jamais.
enum CallAvailabilityLiveState {
    /// Hors de tout acteur : `.values` demande hors du fil principal ; un maillon isolé au MainActor y piégerait l'app.
    nonisolated static func stream(
        of userId: String,
        in states: AnyPublisher<[String: CallAvailabilityState], Never>
    ) -> AnyPublisher<CallAvailabilityState?, Never> {
        states
            .map { @Sendable all in CallAvailabilityDisplay.visible(all[userId], at: Date()) }
            .removeDuplicates()
            .eraseToAnyPublisher()
    }

    static func stream(of userId: String) -> AnyPublisher<CallAvailabilityState?, Never> {
        stream(of: userId, in: CallAvailabilityStateStore.shared.$states.eraseToAnyPublisher())
    }
}

/// La ligne discrète sous le titre DÉPLIÉ d'une conversation directe : « Dispo pour un appel jusqu'à 18:30 ». Rien sans
/// statut servi, rien passé `until` — la ligne se relit à la minute et s'efface d'elle-même. « Appeler » est déjà une
/// action de cet en-tête : la ligne n'en ajoute pas.
struct CallAvailabilityHeaderLine: View {
    let userId: String
    @State private var state: CallAvailabilityState?
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Group {
            if let state {
                TimelineView(.everyMinute) { context in
                    if let shown = CallAvailabilityDisplay.visible(state, at: context.date) {
                        CallAvailabilityHeaderText(text: CallAvailabilityWording.readerLine(until: shown.until, now: context.date),
                                                   isDark: colorScheme == .dark).equatable()
                    }
                }
            }
        }
        .task(id: userId) {
            state = nil
            for await next in CallAvailabilityLiveState.stream(of: userId).values {
                state = next
            }
        }
    }
}

/// Feuille Equatable de la ligne d'en-tête : le texte déjà composé et le thème, rien d'autre.
private struct CallAvailabilityHeaderText: View, Equatable {
    let text: String
    let isDark: Bool

    var body: some View {
        Label {
            Text(text)
        } icon: {
            Image(systemName: CallAvailabilityWording.iconName)
                .foregroundStyle(MeeshyColors.success)
                .accessibilityHidden(true)
        }
        .labelStyle(.titleAndIcon)
        .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
        .foregroundStyle(isDark ? Color.white.opacity(MeeshyOpacity.intense) : MeeshyColors.indigo950.opacity(MeeshyOpacity.intense))
        .lineLimit(1)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("callAvailability.header")
    }
}

/// Le détail d'une personne (fiche d'une conversation directe, profil) : « Dispo pour un appel jusqu'à 18:30 ». Feuille
/// Equatable.
struct CallAvailabilityDetailCard: View, Equatable {
    let text: String
    let isDark: Bool

    var body: some View {
        HStack(alignment: .center, spacing: MeeshySpacing.md) {
            Image(systemName: CallAvailabilityWording.iconName)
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
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("callAvailability.detail")
    }
}

/// Le détail vivant d'une personne : rien sans statut, le cache tout de suite, puis chaque changement ; le statut
/// s'efface de lui-même passé `until`.
struct CallAvailabilityDetailSection: View {
    let userId: String
    @State private var state: CallAvailabilityState?
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Group {
            if let state {
                TimelineView(.periodic(from: .now, by: 60)) { context in
                    if let shown = CallAvailabilityDisplay.visible(state, at: context.date) {
                        CallAvailabilityDetailCard(text: CallAvailabilityWording.readerLine(until: shown.until, now: context.date),
                                                   isDark: colorScheme == .dark).equatable()
                    }
                }
            }
        }
        .task(id: userId) {
            state = nil
            for await next in CallAvailabilityLiveState.stream(of: userId).values {
                state = next
            }
        }
    }
}
