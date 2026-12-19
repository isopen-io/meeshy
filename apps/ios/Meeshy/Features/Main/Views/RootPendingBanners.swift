import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

// MARK: - Pending Settings Banner (inline)

/// Le bandeau des réglages en attente, monté par les DEUX racines (l'iPad ne le montrait pas : un réglage en file
/// hors ligne n'y laissait aucune trace). Une story en attente n'a pas de bandeau : elle se lit à l'horloge de
/// l'anneau du tray et de « File » (#15223, décision du porteur #14879).
///
/// Sa source est la file durable UNIQUE depuis #24933 (`OutboxKind.userSettingsRawValues`).
struct RootPendingBanners: View {
    var body: some View {
        VStack(spacing: MeeshySpacing.xs + 2) {
            PendingSettingsBannerInline()
            Spacer()
        }
        .padding(.top, MeeshySpacing.xxxl + MeeshySpacing.lg)
        .zIndex(189)
    }
}

private struct PendingSettingsBannerInline: View {
    @State private var pendingCount: Int = 0
    @State private var subscription: AnyCancellable?

    var body: some View {
        Group {
            if pendingCount > 0 {
                HStack(spacing: MeeshySpacing.sm) {
                    Image(systemName: "arrow.triangle.2.circlepath")
                        .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                        .foregroundStyle(MeeshyColors.indigo950)

                    Text("\(String(localized: "root.pending_changes", defaultValue: "Modifications en attente", bundle: .main)) (\(pendingCount))")
                        .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                        .foregroundStyle(MeeshyColors.indigo950)
                        .lineLimit(1)
                        .layoutPriority(1)

                    Spacer(minLength: MeeshySpacing.sm)

                    // La version FR est plus longue : shrink-avant-troncature pour rester lisible.
                    Text(String(localized: "root.sync_on_reconnect", defaultValue: "Synchronisation au retour en ligne", bundle: .main))
                        .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .regular))
                        .foregroundStyle(MeeshyColors.indigo950.opacity(0.72))
                        .lineLimit(1)
                        .minimumScaleFactor(0.75)
                        .truncationMode(.tail)
                }
                .padding(.horizontal, MeeshySpacing.md + 2)
                .padding(.vertical, MeeshySpacing.sm)
                // Ambre `warning` (état en attente / hors-ligne) ; texte foncé pour le contraste.
                .background(
                    LinearGradient(
                        colors: [
                            MeeshyColors.warning,
                            MeeshyColors.amber500
                        ],
                        startPoint: .leading,
                        endPoint: .trailing
                    )
                )
                .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm))
                .shadow(color: MeeshyColors.warning.opacity(MeeshyOpacity.medium), radius: MeeshyShadow.medium.radius, y: 2)
                .padding(.horizontal, MeeshySpacing.lg)
                .meeshyTransition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .meeshyAnimation(MeeshyAnimation.springDefault, reduced: MeeshyMotion.reducedFade, value: pendingCount)
        .task {
            // #24933 — la file unique, filtrée aux genres qui portent un
            // RÉGLAGE. Le bandeau lisait `SettingsActionQueue`, une seconde file
            // durable partie avec ce lot ; il lit maintenant la même source que
            // la pastille de synchro, ce qui lui fait voir en plus les réglages
            // de préférences (`.updateSettings`), déjà enfilés et jusqu'ici
            // invisibles ici.
            //
            // Le flux rend sa valeur COURANTE à l'abonnement (sémantique
            // `CurrentValueSubject`) : aucune lecture initiale à part, donc
            // aucune fenêtre où le bandeau dirait zéro alors que la file porte
            // déjà quelque chose.
            let settingsKinds = OutboxKind.userSettingsRawValues
            subscription = OfflineQueue.shared.pendingUIItemsPublisher
                .map { items in
                    items.filter { item in
                        guard case .other(let rawKind) = item.kind else { return false }
                        return settingsKinds.contains(rawKind)
                    }.count
                }
                .removeDuplicates()
                .receive(on: DispatchQueue.main)
                .sink { count in
                    pendingCount = count
                }
        }
        .onDisappear {
            subscription?.cancel()
            subscription = nil
        }
    }
}
