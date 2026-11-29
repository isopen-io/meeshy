import SwiftUI
import MeeshySDK
import MeeshyUI

/// LA PAGE DU CARNET (#9382) — les photos gardées (partager, retirer) et les
/// moments en attente (« Photographier »). Rien n'est promis qui ne soit dans
/// l'appareil ; aucune image n'est envoyée au serveur.
struct GameNotebookPage: View {
    @StateObject private var viewModel = GameNotebookViewModel(visited: GameNotebookPage.visitCarnet)
    @State private var taking: GamePhotoSession?
    @State private var sharing: UIImage?
    @State private var openNoteID: String?
    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        GamePageScaffold(
            title: String(localized: "game.notebook.page_title", defaultValue: "La Chronique", bundle: .main),
            identifier: "game.notebook.page"
        ) {
            VStack(alignment: .leading, spacing: MeeshySpacing.xl) {
                if viewModel.isLoaded && viewModel.isEmpty { emptyState }
                if !viewModel.pending.isEmpty { pendingSection }
                if !viewModel.catchUp.isEmpty { catchUpSection }
                if !viewModel.kept.isEmpty { keptSection }
                if viewModel.isLoaded { placeCaption }
            }
        }
        .task { await viewModel.load() }
        .fullScreenCover(item: $taking) { session in
            GamePhotoFlowView(session: session) {
                taking = nil
                Task { await viewModel.load() }
            }
        }
        .sheet(item: Binding(get: { sharing.map(SharedImage.init) }, set: { sharing = $0?.image })) { item in
            ShareSheet(activityItems: [item.image])
        }
    }

    /// Ouvrir la Chronique éteint sa pastille pour le compte connecté (`carnetVisited`, comme sur le web).
    @MainActor
    private static func visitCarnet() {
        guard let userId = AuthManager.shared.currentUser?.id, !userId.isEmpty else { return }
        GamePhotoInvitations.shared.carnetVisited(userId: userId)
    }

    private struct SharedImage: Identifiable {
        let image: UIImage
        var id: ObjectIdentifier { ObjectIdentifier(image) }
    }

    /// La place qu'occupe le carnet, et où vivent ses photos (#10161) : elles ne quittent pas l'appareil.
    private var placeCaption: some View {
        let deviceOnly = String(localized: "game.notebook.device_only", defaultValue: "Tes photos vivent sur cet appareil.", bundle: .main)
        let size = MediaFormat.bytes(viewModel.occupiedBytes)
        let occupied = String(format: String(localized: "game.notebook.size", defaultValue: "La Chronique occupe %@.", bundle: .main), size)
        return Text(viewModel.occupiedBytes > 0 ? "\(occupied) \(deviceOnly)" : deviceOnly)
            .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .regular))
            .foregroundStyle(theme.textMuted)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityIdentifier("game.notebook.place")
    }

    /// Les exemples de signes ne se lisent pas au repos : l'état vide tient en une ligne, le (i) répond à « quand ? ».
    private var whenNote: MeeshyInfoNote {
        MeeshyInfoNote(
            question: String(localized: "game.notebook.when", defaultValue: "Quand une photo est-elle proposée ?", bundle: .main),
            text: String(localized: "game.notebook.when.note", defaultValue: "À chaque signe de tes aïeux, une photo avec Mee et Meo : un rang, une première Meesh, une Flamme de 7 jours.", bundle: .main)
        )
    }

    private var emptyState: some View {
        VStack(spacing: MeeshySpacing.sm) {
            MeeStickerFilmView(filmID: "meo-selfie", animated: false, side: 96, animates: false, pixelCap: 240)
                .frame(width: 96, height: 96)
                .accessibilityHidden(true)
            MeeshyInfoNoted(note: whenNote, openNoteID: $openNoteID, tint: theme.textMuted) {
                Text(String(
                    localized: "game.notebook.empty",
                    defaultValue: "Ta Chronique attend sa première page.",
                    bundle: .main
                ))
                .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .medium))
                .foregroundColor(theme.textMuted)
                .multilineTextAlignment(.center)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(MeeshySpacing.lg)
    }

    private var pendingSection: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            Text(String(localized: "game.notebook.pending", defaultValue: "En attente", bundle: .main))
                .font(MeeshyFont.relative(MeeshyFont.titleSize, weight: .bold))
                .foregroundStyle(theme.textPrimary)
                .accessibilityAddTraits(.isHeader)
            ForEach(viewModel.pending) { entry in
                HStack(spacing: MeeshySpacing.md) {
                    entryTitles(entry)
                    Spacer(minLength: 0)
                    Button {
                        HapticFeedback.light()
                        taking = viewModel.makeSession(for: entry)
                    } label: {
                        Text(String(localized: "game.photo.offer.start", defaultValue: "Photographier", bundle: .main))
                            .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
                            .foregroundStyle(MeeshyColors.brandPrimary)
                            .padding(.horizontal, MeeshySpacing.md)
                            .frame(minHeight: 44)
                            .background(Capsule().fill(MeeshyColors.brandPrimary.opacity(0.12)))
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("game.notebook.take")
                }
                .padding(MeeshySpacing.md)
                .background(RoundedRectangle(cornerRadius: MeeshyRadius.md).fill(theme.backgroundSecondary))
            }
        }
    }

    /// À RATTRAPER (#9961, #9962) : chaque étape déjà franchie sans photo, dans l'ordre. La première de sa
    /// piste se photographie ; les suivantes, estompées et verrouillées, disent laquelle prendre d'abord.
    private var catchUpSection: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            Text(String(localized: "game.notebook.catch_up", defaultValue: "À rattraper", bundle: .main))
                .font(MeeshyFont.relative(MeeshyFont.titleSize, weight: .bold))
                .foregroundStyle(theme.textPrimary)
                .accessibilityAddTraits(.isHeader)
            ForEach(viewModel.catchUp) { step in
                catchUpRow(step)
            }
        }
    }

    @ViewBuilder
    private func catchUpRow(_ step: PhotoCatchUpEntry) -> some View {
        let blocker = step.blockedBy.map { viewModel.title(ofStep: $0) ?? $0 }
        let lockedLine = blocker.map { name in
            String(localized: "game.notebook.catch_up_locked", defaultValue: "Prends d’abord : \(name)", bundle: .main)
        }
        HStack(spacing: MeeshySpacing.md) {
            VStack(alignment: .leading, spacing: 2) {
                Text(step.moment.kicker)
                    .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
                    .textCase(.uppercase)
                    .foregroundStyle(theme.textMuted)
                Text(step.moment.title)
                    .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .bold))
                    .foregroundStyle(theme.textPrimary)
                if let lockedLine {
                    Text(lockedLine)
                        .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .medium))
                        .foregroundStyle(theme.textMuted)
                }
            }
            Spacer(minLength: 0)
            if step.isOpen {
                Button {
                    HapticFeedback.light()
                    taking = viewModel.makeSession(for: step)
                } label: {
                    Text(String(localized: "game.photo.offer.start", defaultValue: "Photographier", bundle: .main))
                        .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
                        .foregroundStyle(MeeshyColors.brandPrimary)
                        .padding(.horizontal, MeeshySpacing.md)
                        .frame(minHeight: 44)
                        .background(Capsule().fill(MeeshyColors.brandPrimary.opacity(0.12)))
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("game.notebook.catch_up.take")
            } else {
                Image(systemName: "lock.fill")
                    .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                    .foregroundStyle(theme.textMuted)
                    .frame(minWidth: 44, minHeight: 44)
                    .accessibilityHidden(true)
            }
        }
        .padding(MeeshySpacing.md)
        .background(RoundedRectangle(cornerRadius: MeeshyRadius.md).fill(theme.backgroundSecondary))
        .opacity(step.isOpen ? 1 : 0.55)
        .accessibilityElement(children: step.isOpen ? .contain : .ignore)
        .accessibilityLabel(lockedLine.map { "\(step.moment.title). \($0)" } ?? step.moment.title)
        .accessibilityIdentifier(step.isOpen ? "game.notebook.catch_up.open" : "game.notebook.catch_up.locked")
    }

    private var keptSection: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            Text(String(localized: "game.notebook.kept", defaultValue: "Photos gardées", bundle: .main))
                .font(MeeshyFont.relative(MeeshyFont.titleSize, weight: .bold))
                .foregroundStyle(theme.textPrimary)
                .accessibilityAddTraits(.isHeader)
            ForEach(viewModel.kept) { entry in
                HStack(alignment: .top, spacing: MeeshySpacing.md) {
                    Group {
                        if let image = viewModel.thumbnails[entry.momentId] {
                            Image(uiImage: image).resizable().scaledToFill()
                        } else {
                            Rectangle().fill(theme.textMuted.opacity(0.15))
                        }
                    }
                    .frame(width: 72, height: 128)
                    .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm, style: .continuous))
                    .accessibilityLabel(String(localized: "game.notebook.photo_a11y", defaultValue: "Photo : \(entry.title)", bundle: .main))
                    VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                        entryTitles(entry)
                        HStack(spacing: MeeshySpacing.sm) {
                            smallButton(String(localized: "game.photo.share", defaultValue: "Partager", bundle: .main), id: "game.notebook.share") {
                                Task { sharing = await viewModel.fullImage(of: entry, square: false) }
                            }
                            smallButton(String(localized: "game.notebook.remove", defaultValue: "Retirer", bundle: .main), id: "game.notebook.remove") {
                                Task { await viewModel.remove(entry) }
                            }
                        }
                    }
                    Spacer(minLength: 0)
                }
                .padding(MeeshySpacing.md)
                .background(RoundedRectangle(cornerRadius: MeeshyRadius.md).fill(theme.backgroundSecondary))
            }
            if viewModel.removalFailed {
                GameErrorLine(
                    message: String(localized: "game.notebook.remove_failed", defaultValue: "La Chronique n’a pas pu retirer cette photo.", bundle: .main),
                    identifier: "game.notebook.remove.error"
                )
            }
        }
    }

    private func entryTitles(_ entry: NotebookEntry) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(entry.kicker)
                .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
                .textCase(.uppercase)
                .foregroundStyle(theme.textMuted)
            Text(entry.title)
                .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .bold))
                .foregroundStyle(theme.textPrimary)
            Text(entry.createdAt.formatted(date: .abbreviated, time: .omitted))
                .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .medium))
                .foregroundStyle(theme.textMuted)
        }
    }

    private func smallButton(_ title: String, id: String, action: @escaping () -> Void) -> some View {
        Button {
            HapticFeedback.light()
            action()
        } label: {
            Text(title)
                .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
                .foregroundStyle(MeeshyColors.brandPrimary)
                .padding(.horizontal, MeeshySpacing.md)
                .frame(minHeight: 44)
                .background(Capsule().fill(MeeshyColors.brandPrimary.opacity(0.12)))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(id)
    }
}

extension GamePhotoSession: Identifiable {
    var id: String { moment.id }
}
