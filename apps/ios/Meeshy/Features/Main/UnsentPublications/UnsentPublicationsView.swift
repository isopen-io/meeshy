import SwiftUI
import MeeshySDK
import MeeshyUI

/// **« Brouillons et envois »** (#13415, #26958) : chaque post ou réel que le
/// serveur n'a pas confirmé, avec sa progression ou ce qui l'a arrêté (rouvrir
/// en brouillon, réessayer, supprimer), puis les brouillons à reprendre.
struct UnsentPublicationsView: View {
    @ObservedObject var viewModel: UnsentPublicationsViewModel
    /// L'hôte ferme cette feuille puis ouvre le composeur, qui reprend le brouillon.
    let onReopen: () -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var deleteCandidate: DeleteCandidate?

    private enum DeleteCandidate {
        case publication(UnsentPublication)
        case draft(ComposerAutosaveSummary)
    }

    var body: some View {
        NavigationStack {
            content
                .navigationTitle(UnsentPublicationsCopy.archive)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button {
                            dismiss()
                        } label: {
                            Image(systemName: "xmark")
                        }
                        .accessibilityLabel(String(localized: "common.close", defaultValue: "Fermer", bundle: .main))
                    }
                }
        }
        .task { await viewModel.load() }
        .confirmationDialog(UnsentPublicationsCopy.deleteConfirmTitle,
                            isPresented: Binding(get: { deleteCandidate != nil },
                                                 set: { if !$0 { deleteCandidate = nil } }),
                            titleVisibility: .visible,
                            presenting: deleteCandidate) { candidate in
            Button(UnsentPublicationsCopy.delete, role: .destructive) {
                delete(candidate)
            }
            Button(UnsentPublicationsCopy.cancel, role: .cancel) {}
        } message: { _ in
            Text(UnsentPublicationsCopy.deleteConfirmMessage)
        }
    }

    @ViewBuilder
    private var content: some View {
        if viewModel.hasLoaded && viewModel.count == 0 {
            AdaptiveContentUnavailableView(UnsentPublicationsCopy.empty, systemImage: "checkmark.circle")
        } else {
            List {
                if !viewModel.publications.isEmpty { publicationsSection }
                if !viewModel.drafts.isEmpty { draftsSection }
            }
            .listStyle(.plain)
            .refreshable { await viewModel.load() }
        }
    }

    private var publicationsSection: some View {
        Section(UnsentPublicationsCopy.title) {
            ForEach(viewModel.publications) { publication in
                UnsentPublicationRow(
                    publication: publication,
                    fraction: viewModel.fractions[publication.id],
                    canReopen: viewModel.canReopen(publication.id),
                    onReopen: { reopen(publication.id) },
                    onRetry: { retry(publication.id) },
                    onDelete: { deleteCandidate = .publication(publication) }
                )
            }
        }
    }

    private var draftsSection: some View {
        Section(UnsentPublicationsCopy.drafts) {
            ForEach(viewModel.drafts) { draft in
                PublicationDraftRow(
                    draft: draft,
                    onResume: {
                        viewModel.resume(draft)
                        openComposer()
                    },
                    onDelete: { deleteCandidate = .draft(draft) }
                )
            }
        }
    }

    private func openComposer() {
        HapticFeedback.success()
        onReopen()
        dismiss()
    }

    private func retry(_ id: String) {
        Task {
            guard await viewModel.retry(id) else {
                return FeedbackToastManager.shared.showError(UnsentPublicationsCopy.retryError)
            }
        }
    }

    private func delete(_ candidate: DeleteCandidate) {
        switch candidate {
        case .draft(let draft):
            viewModel.delete(draft)
        case .publication(let publication):
            Task { UnsentPublicationsToast.deletion(await viewModel.delete(publication.id)) }
        }
    }

    private func reopen(_ id: String) {
        Task {
            switch await viewModel.reopen(id) {
            case .reopened:
                openComposer()
            case .keptAsDraft:
                FeedbackToastManager.shared.showSuccess(UnsentPublicationsCopy.deleted)
            case .alreadySending:
                FeedbackToastManager.shared.showError(UnsentPublicationsCopy.alreadySent)
            case .failed:
                FeedbackToastManager.shared.showError(UnsentPublicationsCopy.deleteError)
            }
        }
    }
}

enum UnsentPublicationsToast {
    static func deletion(_ verdict: PublicationCancellation) {
        switch verdict {
        case .removed, .cancelRequested: FeedbackToastManager.shared.showSuccess(UnsentPublicationsCopy.deleted)
        case .notFound: FeedbackToastManager.shared.showError(UnsentPublicationsCopy.alreadySent)
        case .failed: FeedbackToastManager.shared.showError(UnsentPublicationsCopy.deleteError)
        }
    }
}

/// Une publication en attente : vignette du premier média, extrait, état.
struct UnsentPublicationRow: View {
    let publication: UnsentPublication
    let fraction: Double?
    let canReopen: Bool
    let onReopen: () -> Void
    let onRetry: () -> Void
    let onDelete: () -> Void

    private var excerpt: String {
        let texte = publication.draft.content.trimmingCharacters(in: .whitespacesAndNewlines)
        return texte.isEmpty ? UnsentPublicationsCopy.typeLabel(publication.draft.type) : texte
    }

    private var stateColor: Color {
        publication.state == .failed ? MeeshyColors.error : Color.secondary
    }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            HStack(alignment: .top, spacing: MeeshySpacing.md) {
                UnsentPublicationThumbnail(url: publication.draft.localMediaURLs.first)
                VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                    Text(excerpt)
                        .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                        .lineLimit(2)
                    Text("\(UnsentPublicationsCopy.typeLabel(publication.draft.type)) · \(RelativeTimeFormatter.fullString(for: publication.draft.createdAt))")
                        .font(MeeshyFont.relative(MeeshyFont.footnoteSize))
                        .foregroundStyle(Color.secondary)
                    Label(PublicationStatusCopy.state(publication.state, fraction: fraction),
                          systemImage: PublicationStatusCopy.symbol(publication.state))
                        .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
                        .foregroundStyle(stateColor)
                    if publication.state != .failed, let fraction {
                        ProgressView(value: fraction).tint(MeeshyColors.indigo400).accessibilityHidden(true)
                    }
                    if publication.state == .failed {
                        Text(UnsentPublicationFailureReason(lastError: publication.lastError).message)
                            .font(MeeshyFont.relative(MeeshyFont.smallSize))
                            .foregroundStyle(Color.secondary)
                            .lineLimit(2)
                    }
                }
                Spacer(minLength: 0)
            }
            .accessibilityElement(children: .combine)
            actions
        }
        .padding(.vertical, MeeshySpacing.xs)
    }

    private var actions: some View {
        HStack(spacing: MeeshySpacing.sm) {
            if canReopen {
                Button(action: onReopen) {
                    Label(UnsentPublicationsCopy.reopen, systemImage: "square.and.pencil")
                        .frame(minHeight: 44)
                }
                .buttonStyle(.borderedProminent)
                .tint(MeeshyColors.brandPrimary)
            }
            if publication.state == .failed {
                Button(action: onRetry) {
                    Label(UnsentPublicationsCopy.retry, systemImage: "arrow.clockwise")
                        .frame(minHeight: 44)
                }
                .buttonStyle(.bordered)
            }
            Spacer(minLength: 0)
            Button(role: .destructive, action: onDelete) {
                Image(systemName: "trash")
                    .frame(minWidth: 44, minHeight: 44)
            }
            .buttonStyle(.borderless)
            .accessibilityLabel(UnsentPublicationsCopy.delete)
        }
        .labelStyle(.titleAndIcon)
        .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
    }
}

/// Un brouillon : aperçu, début du texte, date, et « Reprendre » (#26958).
struct PublicationDraftRow: View {
    let draft: ComposerAutosaveSummary
    let onResume: () -> Void
    let onDelete: () -> Void

    private var excerpt: String {
        let texte = draft.text.trimmingCharacters(in: .whitespacesAndNewlines)
        return texte.isEmpty ? UnsentPublicationsCopy.typeLabel(draft.format) : texte
    }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            HStack(alignment: .top, spacing: MeeshySpacing.md) {
                UnsentPublicationThumbnail(url: draft.previewURL)
                VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                    Text(excerpt)
                        .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                        .lineLimit(2)
                    Text("\(UnsentPublicationsCopy.typeLabel(draft.format)) · \(RelativeTimeFormatter.fullString(for: draft.savedAt))")
                        .font(MeeshyFont.relative(MeeshyFont.footnoteSize))
                        .foregroundStyle(Color.secondary)
                }
                Spacer(minLength: 0)
            }
            .accessibilityElement(children: .combine)
            HStack(spacing: MeeshySpacing.sm) {
                Button(action: onResume) {
                    Label(UnsentPublicationsCopy.resume, systemImage: "square.and.pencil").frame(minHeight: 44)
                }
                .buttonStyle(.borderedProminent)
                .tint(MeeshyColors.brandPrimary)
                Spacer(minLength: 0)
                Button(role: .destructive, action: onDelete) {
                    Image(systemName: "trash").frame(minWidth: 44, minHeight: 44)
                }
                .buttonStyle(.borderless)
                .accessibilityLabel(UnsentPublicationsCopy.delete)
            }
            .labelStyle(.titleAndIcon)
            .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
        }
        .padding(.vertical, MeeshySpacing.xs)
    }
}

/// La vignette du premier média encore sur l'appareil, décodée hors du fil
/// principal et à la taille de la case.
private struct UnsentPublicationThumbnail: View {
    let url: URL?
    @State private var image: UIImage?

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: MeeshyRadius.sm).fill(Color.secondary.opacity(0.15))
            if let image {
                Image(uiImage: image).resizable().scaledToFill()
            } else {
                Image(systemName: url == nil ? "text.alignleft" : "photo")
                    .foregroundStyle(Color.secondary)
            }
        }
        .frame(width: 56, height: 56)
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm))
        .accessibilityHidden(true)
        .task(id: url) {
            guard let url else { return }
            image = await Self.decode(url)
        }
    }

    @concurrent
    private static func decode(_ url: URL) async -> UIImage? {
        SceneImageDownsampling.image(fileAt: url, maxPixelSize: 168)
    }
}
