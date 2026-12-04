import Combine
import SwiftUI
import MeeshySDK
import MeeshyUI

/// L'état « ne se sent pas bien » d'une personne, vivant (#18749) : la valeur du cache tout de suite, puis chacun de
/// ses changements. Un état passé `expiresAt` ne sort jamais.
enum UnwellLiveState {
    /// Hors de tout acteur : `.values` demande hors du fil principal ; un maillon isolé au MainActor y piégerait l'app.
    nonisolated static func stream(
        of userId: String,
        in states: AnyPublisher<[String: UnwellState], Never>
    ) -> AnyPublisher<UnwellState?, Never> {
        states
            .map { @Sendable all in UnwellDisplay.visible(all[userId], at: Date()) }
            .removeDuplicates()
            .eraseToAnyPublisher()
    }

    static func stream(of userId: String) -> AnyPublisher<UnwellState?, Never> {
        stream(of: userId, in: UnwellStateStore.shared.$states.eraseToAnyPublisher())
    }
}

/// La ligne discrète sous le titre DÉPLIÉ d'une conversation directe : « Ne se sent pas bien depuis 14:10 ». Rien sans
/// état servi, rien passé `expiresAt` — la ligne se relit à la minute et s'efface d'elle-même. « Appeler » et
/// « Écrire » sont déjà les actions de cet en-tête : la ligne n'en ajoute pas.
struct UnwellHeaderLine: View {
    let userId: String
    @State private var state: UnwellState?
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Group {
            if let state {
                TimelineView(.everyMinute) { context in
                    if let shown = UnwellDisplay.visible(state, at: context.date) {
                        UnwellHeaderText(text: UnwellWording.headline(shown, now: context.date),
                                         isDark: colorScheme == .dark).equatable()
                    }
                }
            }
        }
        .task(id: userId) {
            state = nil
            for await next in UnwellLiveState.stream(of: userId).values {
                state = next
            }
        }
    }
}

/// Feuille Equatable de la ligne d'en-tête : le texte déjà composé et le thème, rien d'autre.
private struct UnwellHeaderText: View, Equatable {
    let text: String
    let isDark: Bool

    var body: some View {
        Label {
            Text(text)
        } icon: {
            Image(systemName: UnwellWording.iconName)
                .foregroundStyle(MeeshyColors.warning)
                .accessibilityHidden(true)
        }
        .labelStyle(.titleAndIcon)
        .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
        .foregroundStyle(isDark ? Color.white.opacity(MeeshyOpacity.intense) : MeeshyColors.indigo950.opacity(MeeshyOpacity.intense))
        .lineLimit(1)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("unwell.header")
    }
}

/// Le détail d'une personne (fiche d'une conversation directe, profil) : « Ne se sent pas bien depuis 14:10 ». Feuille
/// Equatable.
struct UnwellDetailCard: View, Equatable {
    let text: String
    let isDark: Bool

    var body: some View {
        HStack(alignment: .center, spacing: MeeshySpacing.md) {
            Image(systemName: UnwellWording.iconName)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(MeeshyColors.warning)
                .accessibilityHidden(true)
            Text(text)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(isDark ? Color.white : Color.primary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(MeeshySpacing.md)
        .background(MeeshyColors.warning.opacity(MeeshyOpacity.subtle))
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("unwell.detail")
    }
}

/// Le détail vivant d'une personne : rien sans état, le cache tout de suite, puis chaque changement ; l'état s'efface de
/// lui-même passé `expiresAt`.
struct UnwellDetailSection: View {
    let userId: String
    @State private var state: UnwellState?
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Group {
            if let state {
                TimelineView(.periodic(from: .now, by: 60)) { context in
                    if let shown = UnwellDisplay.visible(state, at: context.date) {
                        UnwellDetailCard(text: UnwellWording.headline(shown, now: context.date),
                                         isDark: colorScheme == .dark).equatable()
                    }
                }
            }
        }
        .task(id: userId) {
            state = nil
            for await next in UnwellLiveState.stream(of: userId).values {
                state = next
            }
        }
    }
}
