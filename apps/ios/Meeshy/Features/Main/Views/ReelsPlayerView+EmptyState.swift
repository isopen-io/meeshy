import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Ce que le pager rend quand il n'a aucun réel
//
// Extrait de `ReelsPlayerView.swift` (#7007) : le fichier hôte est hors budget
// (1 200 lignes dures), et la directive interdit d'y AJOUTER avant d'en avoir
// extrait. Trois états vivent ici, et c'est leur distinction qui est le
// correctif — l'ancien code n'en connaissait que deux, si bien qu'une PANNE
// réseau se rendait « Aucun réel pour le moment » : le lecteur croyait qu'il
// n'existait rien, et n'avait aucun chemin pour réessayer.

extension ReelsPlayerView {

    @ViewBuilder
    var emptyState: some View {
        if let failure = viewModel.loadFailure, viewModel.reels.isEmpty {
            loadFailureState(message: failure)
        } else if viewModel.hasLoadedOnce {
            noReelsState
        } else {
            // Instant App cold-start: a shimmering full-bleed placeholder (same
            // treatment as `ReelPoster`'s own loading state) instead of a bare
            // spinner — `hasLoadedOnce` only ever stays `false` for the instant
            // between `seed()`/`coldStart()` being called and their (cache-first,
            // synchronous) first `apply(reels:startId:)`.
            Color.black.shimmer()
                .ignoresSafeArea()
                .accessibilityHidden(true)
        }
    }

    private var noReelsState: some View {
        VStack(spacing: MeeshySpacing.mdPlus) {
            // Glyphe héros décoratif, masqué à VoiceOver (le texte porte le
            // sens). La taille SCALE : rien ne l'entoure qui déborderait, et un
            // fichier neuf n'a pas droit à une taille figée — la garde
            // `FixedFontSizeGuardTests` ne connaît d'exception que pour la
            // dette gelée du 264i, jamais pour un arrivant.
            Image(systemName: "play.rectangle.on.rectangle")
                .font(MeeshyFont.relative(MeeshyIconSize.hero))
                .foregroundStyle(MeeshyColors.mediaChromeTertiary)
                .accessibilityHidden(true)
            Text(String(localized: "reels.empty", defaultValue: "Aucun réel pour le moment", bundle: .main))
                .font(MeeshyFont.relative(MeeshyFont.headlineSize, weight: .semibold))
                .foregroundStyle(MeeshyColors.mediaChromeForeground)
        }
        .accessibilityElement(children: .combine)
    }

    /// Une panne DIT qu'elle en est une, et propose d'en sortir.
    private func loadFailureState(message: String) -> some View {
        ReelsLoadFailureState(message: message) { await viewModel.retryLoad() }
    }
}

/// La panne du pager, par le bloc d'état du kit (K38, #25461) : la même forme
/// que l'échec d'ouverture d'un réel (`ReelOpenFailureView`). « Réessayer »
/// passe en attente pendant la relance : deux appuis n'en lancent qu'une. Le
/// fond du pager est noir plein écran : le bloc prend le schéma sombre.
struct ReelsLoadFailureState: View {
    let message: String
    let onRetry: @MainActor () async -> Void

    @State private var isRetrying = false

    var body: some View {
        MeeshyStateBlock(
            kind: .error,
            title: message,
            primary: MeeshyStateBlockAction(title: String(localized: "common.retry"), isPending: isRetrying) { retry() },
            art: .none
        )
        .environment(\.colorScheme, .dark)
    }

    private func retry() {
        guard !isRetrying else { return }
        Task {
            isRetrying = true
            await onRetry()
            isRetrying = false
        }
    }
}
