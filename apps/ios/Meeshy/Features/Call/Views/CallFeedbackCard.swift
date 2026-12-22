import SwiftUI
import MeeshySDK
import MeeshyUI

/// #8072 — la carte de note d'après-appel : posée en bas de l'écran, elle ne
/// couvre rien et ne bloque aucun geste. Cinq étoiles (4 ou 5 partent d'un
/// toucher), les motifs en dessous pour une note basse, « Plus tard » pour
/// fermer. Elle se retire seule si personne n'y touche.
struct CallFeedbackCard: View {
    @ObservedObject var viewModel: CallFeedbackViewModel
    let prompt: CallFeedbackPrompt

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private static let starColor = MeeshyColors.warning

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            header
            stars
            if viewModel.pendingRating != nil {
                issues
            }
        }
        .padding(MeeshySpacing.lg)
        .frame(maxWidth: 420)
        .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.xl, style: .continuous), tone: .theme)
        .shadow(color: .black.opacity(MeeshyOpacity.light), radius: 16, y: 8)
        .padding(.horizontal, MeeshySpacing.lg)
        .accessibilityElement(children: .contain)
        .animation(Self.layoutAnimation(reduceMotion: reduceMotion), value: viewModel.pendingRating)
        .task(id: prompt.callId) {
            guard await cancellableSleep(for: CallFeedbackViewModel.idleTimeout), !Task.isCancelled else { return }
            viewModel.expire()
        }
    }

    /// Loi 17.10 — la carte s'agrandit par le rebond discret `rise` du kit ; sous « Réduire les
    /// animations », elle prend sa taille d'un coup et ses motifs entrent par un fondu court (leur
    /// transition), sans mouvement.
    private static func layoutAnimation(reduceMotion: Bool) -> Animation? {
        reduceMotion ? Animation?.none : MeeshyMotion.animation(.rise, reduce: false)
    }

    /// Les motifs entrent et sortent en fondu court, le fondu réduit du kit.
    static let issuesFade = MeeshyMotion.animation(.rise, reduce: true)

    private var header: some View {
        HStack(alignment: .top, spacing: MeeshySpacing.sm) {
            Text(title)
                .font(.headline)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityAddTraits(.isHeader)
            MeeshyGlassButton(
                systemImage: "xmark",
                label: String(localized: "call.feedback.later", defaultValue: "Plus tard", bundle: .main),
                size: .s32,
                tone: .theme
            ) {
                viewModel.dismiss()
            }
        }
    }

    private var title: String {
        guard let name = prompt.peerName, !name.isEmpty else {
            return String(localized: "call.feedback.title.anonymous", defaultValue: "Comment était l'appel ?", bundle: .main)
        }
        return String(localized: "call.feedback.title", defaultValue: "Comment était l'appel avec \(name) ?", bundle: .main)
    }

    private var stars: some View {
        HStack(spacing: MeeshySpacing.xs) {
            ForEach(Array(CallQualityFeedback.ratingRange), id: \.self) { value in
                starButton(value)
            }
        }
        .frame(maxWidth: .infinity)
    }

    private func starButton(_ value: Int) -> some View {
        let lit = (viewModel.pendingRating ?? 0) >= value
        return Button {
            viewModel.rate(value)
        } label: {
            Image(systemName: lit ? "star.fill" : "star")
                .font(.title2)
                .foregroundStyle(lit ? Self.starColor : Color.secondary)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(String(localized: "call.feedback.star", defaultValue: "\(value) sur 5", bundle: .main))
        .accessibilityAddTraits(viewModel.pendingRating == value ? .isSelected : [])
    }

    private var issues: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.smPlus) {
            Text(String(localized: "call.feedback.issues.title", defaultValue: "Qu'est-ce qui a gêné ?", bundle: .main))
                .font(.subheadline)
                .foregroundStyle(.secondary)
            MeeshyChipRow(
                viewModel.availableIssues.map { MeeshyChip(id: $0, title: Self.label(for: $0)) },
                selection: Set(viewModel.selectedIssues),
                label: String(localized: "call.feedback.issues.title", defaultValue: "Qu'est-ce qui a gêné ?", bundle: .main),
                mode: .multiple,
                layout: .wrap,
                surface: .theme,
                onChange: { _, tapped in viewModel.toggle(tapped) }
            )
            HStack {
                Spacer()
                MeeshyButton(
                    String(localized: "call.feedback.send", defaultValue: "Envoyer", bundle: .main),
                    kind: .primary,
                    size: .s44
                ) {
                    viewModel.send()
                }
            }
        }
        .transition(AnyTransition.opacity.animation(Self.issuesFade))
    }

    static func label(for issue: CallFeedbackIssue) -> String {
        switch issue {
        case .audioQuality:
            return String(localized: "call.feedback.issue.audio_quality", defaultValue: "Son de mauvaise qualité", bundle: .main)
        case .videoQuality:
            return String(localized: "call.feedback.issue.video_quality", defaultValue: "Vidéo figée ou floue", bundle: .main)
        case .echo:
            return String(localized: "call.feedback.issue.echo", defaultValue: "Écho", bundle: .main)
        case .dropped:
            return String(localized: "call.feedback.issue.dropped", defaultValue: "Coupures", bundle: .main)
        case .sync:
            return String(localized: "call.feedback.issue.sync", defaultValue: "Son et image décalés", bundle: .main)
        case .other:
            return String(localized: "call.feedback.issue.other", defaultValue: "Autre chose", bundle: .main)
        }
    }
}
