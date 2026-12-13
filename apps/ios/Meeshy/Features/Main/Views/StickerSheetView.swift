import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Ce que la fiche offre de GARDER** (#23113) : une seule rangée, et aucune quand le message retient son
/// contenu (`ReceivedSticker.keeps`). Ce qu'on possède déjà se met en favori ; seul ce qu'on n'a pas se
/// dépose dans « Mes stickers » (#10688).
nonisolated enum StickerSheetKeepRow: Equatable {
    case favorite(StickerUsageEntry)
    case library

    static func offered(favorite: StickerUsageEntry?, hasPicture: Bool, keeps: Bool) -> StickerSheetKeepRow? {
        guard keeps else { return nil }
        if let favorite { return .favorite(favorite) }
        return hasPicture ? .library : nil
    }
}

/// **La fiche d'un sticker reçu** (#10630) — ce que le toucher ouvre, à la place
/// d'un plein écran d'image : l'aperçu, et « Ajouter à mes stickers » quand il
/// n'y est pas (sinon « Dans mes stickers »). Jamais « Enregistrer l'image » :
/// un sticker n'est pas une photo.
///
/// La fiche ne garde rien de plus que le menu du message (#23113) : `keeps` est le portillon de sortie que
/// l'hôte pose, et l'aperçu se rend dans la couche sécurisée quand la bulle d'origine y est.
struct StickerSheetView: View {
    let sticker: BubbleContent.Sticker
    let savable: StoryStickerLibrary.Savable?
    let isMine: Bool
    var senderName: String? = nil
    let keeps: Bool
    let isCaptureShielded: Bool

    @Environment(\.dismiss) private var dismiss
    @State private var inLibrary = false
    @State private var isAdding = false
    @State private var isFavorite = false

    /// Ce qu'on POSSÈDE déjà (emoji, gabarit du catalogue, Mee) se met en
    /// favori ; seul ce qu'on n'a pas se dépose dans « Mes stickers » (#10688).
    private var favoriteEntry: StickerUsageEntry? {
        MessageStickerFavorite.entry(for: MessageSticker(templateId: sticker.templateId, slots: sticker.slots,
                                                         animation: sticker.animation, emoji: sticker.emoji))
    }

    private static let previewSide: CGFloat = 220

    var body: some View {
        VStack(spacing: 20) {
            MessageStickerArtwork(sticker: sticker, side: Self.previewSide)
                .captureShield(isCaptureShielded)
                .padding(.top, 28)
                .accessibilityLabel(BubbleSticker.accessibilityLabel(for: sticker))

            if let sender = StickerSheetLinks.senderLine(senderName) {
                Text(sender)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .accessibilityIdentifier("message.sticker.sender")
            }

            switch StickerSheetKeepRow.offered(favorite: favoriteEntry, hasPicture: savable != nil, keeps: keeps) {
            case .favorite(let entry)?:
                favoriteRow(entry)
            case .library?:
                libraryRow
            case nil:
                EmptyView()
            }
            if let vitrine = StickerSheetLinks.vitrine(templateId: sticker.templateId) {
                viewPackRow(vitrine)
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, MeeshySpacing.xxl)
        .padding(.bottom, MeeshySpacing.xxl)
        .task {
            if let favoriteEntry { isFavorite = StickerUsageStore.shared.isFavorite(favoriteEntry) }
            await syncLibraryState()
        }
        .modifier(StickerSheetDetents())
    }

    @ViewBuilder
    private var libraryRow: some View {
        if inLibrary {
            // Le texte reste à l'encre du thème : le vert sémantique (#34D399) sur
            // une feuille claire n'atteint pas le contraste d'un libellé — seule
            // l'icône le porte.
            Label {
                Text(String(localized: "message.sticker.inLibrary",
                            defaultValue: "Dans mes stickers", bundle: .main))
            } icon: {
                Image(systemName: "checkmark.circle.fill")
                    .foregroundStyle(MeeshyColors.success)
            }
            .font(.headline)
            .foregroundStyle(.primary)
            .frame(minHeight: 44)
        } else {
            Button {
                add()
            } label: {
                Label(String(localized: "message.sticker.add",
                             defaultValue: "Ajouter à mes stickers", bundle: .main),
                      systemImage: "plus.circle.fill")
                    .font(.headline)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 14)
                    .background(Capsule().fill(MeeshyColors.brandGradient))
                    .foregroundStyle(Color.white)
            }
            .buttonStyle(.plain)
            .disabled(isAdding)
        }
    }

    /// « Voir le pack » ouvre la vitrine des stickers centrée sur CE pack (#10703) : la fiche se
    /// ferme, la porte profonde fait le reste — la même que le lien `meeshy://`.
    private func viewPackRow(_ vitrine: DeepLink) -> some View {
        Button {
            HapticFeedback.light()
            dismiss()
            DeepLinkRouter.shared.pendingDeepLink = vitrine
        } label: {
            Label(String(localized: "message.sticker.viewPack", defaultValue: "Voir le pack", bundle: .main),
                  systemImage: "bag")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(MeeshyColors.indigo500)
                .frame(maxWidth: .infinity, minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("message.sticker.viewPack")
    }

    private func favoriteRow(_ entry: StickerUsageEntry) -> some View {
        Button {
            guard keeps else { return }
            HapticFeedback.light()
            StickerUsageStore.shared.toggleFavorite(entry)
            isFavorite = StickerUsageStore.shared.isFavorite(entry)
        } label: {
            Label(isFavorite ? StickerFavoriteCopy.remove : StickerFavoriteCopy.add,
                  systemImage: isFavorite ? "star.slash" : "star.fill")
                .font(.headline)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 14)
                .background(Capsule().fill(MeeshyColors.brandGradient))
                .foregroundStyle(Color.white)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("message.sticker.favorite")
    }

    private func syncLibraryState() async {
        guard let savable else { return }
        await ReceivedStickerLedger.shared.refresh()
        inLibrary = ReceivedSticker.isInLibrary(
            savable, isMine: isMine, libraryStickerId: sticker.libraryStickerId,
            known: ReceivedStickerLedger.shared.ids)
    }

    private func add() {
        guard keeps, let savable, !isAdding else { return }
        isAdding = true
        HapticFeedback.light()
        Task {
            await ReceivedStickerLedger.shared.add(savable)
            await syncLibraryState()
            isAdding = false
        }
    }
}

private struct StickerSheetDetents: ViewModifier {
    func body(content: Content) -> some View {
        content
            .presentationDetents([.medium])
            .presentationDragIndicator(.visible)
    }
}

private struct StickerSheetOpensKey: EnvironmentKey {
    static let defaultValue = true
}

extension EnvironmentValues {
    /// Faux là où la fiche d'un sticker ne s'ouvre pas : sous un voile, dans l'aperçu d'appui long (#23113).
    /// Un hôte le FERME et ne le rouvre jamais (`transformEnvironment`, jamais une valeur posée à vrai).
    var stickerSheetOpens: Bool {
        get { self[StickerSheetOpensKey.self] }
        set { self[StickerSheetOpensKey.self] = newValue }
    }
}

/// **Le toucher d'un sticker ouvre sa fiche** — posé sur le dessin, jamais sur la
/// rangée. Le toucher est RETARDÉ de la fenêtre du double toucher et ANNULÉ par un
/// second : le double toucher reste au menu du message (conteneur de la cellule).
/// Le geste est SIMULTANÉ — il ne vole rien à l'appui long ni au double toucher.
///
/// **Une seule réponse à « la fiche s'ouvre-t-elle d'ici ? »** (#23113) : `opens`, lue par le toucher COMME par
/// l'action d'accessibilité. Elle est fausse sous un voile et dans l'aperçu d'appui long, et quand elle le
/// devient la fiche ouverte se referme : un flou qui revient n'en laisse pas l'aperçu derrière lui.
struct StickerSheetOnTap: ViewModifier {
    let sticker: BubbleContent.Sticker
    let isMine: Bool
    var senderName: String? = nil
    var isEnabled: Bool = true

    @State private var isPresented = false
    @State private var pendingOpen: Task<Void, Never>?
    @Environment(\.contentExitGate) private var exitGate
    @Environment(\.isCaptureShielded) private var isCaptureShielded
    @Environment(\.stickerSheetOpens) private var hostOpens

    private var opens: Bool { isEnabled && hostOpens }

    private var savable: StoryStickerLibrary.Savable? {
        // L'image d'une fusion est celle d'une MOITIÉ : ce n'est pas le sticker qu'on regarde.
        guard sticker.fusion == nil, let picture = sticker.picture else { return nil }
        return ReceivedSticker.savable(attachmentId: picture.attachmentId, fileUrl: picture.fileUrl)
    }

    func body(content: Content) -> some View {
        content
            .task { await ReceivedStickerLedger.shared.refresh() }
            .simultaneousGesture(TapGesture().onEnded { tapped() }, including: opens ? .all : .subviews)
            .accessibilityAddTraits(opens ? .isButton : [])
            .accessibilityAction { if opens { isPresented = true } }
            .sheet(isPresented: $isPresented) {
                StickerSheetView(sticker: sticker, savable: savable, isMine: isMine, senderName: senderName,
                                 keeps: exitGate.mayLeave(), isCaptureShielded: isCaptureShielded)
            }
            .adaptiveOnChange(of: opens) { _, stillOpens in
                if !stillOpens { close() }
            }
            .onDisappear { pendingOpen?.cancel(); pendingOpen = nil }
    }

    private func close() {
        pendingOpen?.cancel()
        pendingOpen = nil
        isPresented = false
    }

    private func tapped() {
        if let pending = pendingOpen {
            pending.cancel()
            pendingOpen = nil
            return
        }
        pendingOpen = Task { @MainActor in
            guard await cancellableSleep(for: .seconds(ReceivedSticker.doubleTapWindow)), !Task.isCancelled else { return }
            pendingOpen = nil
            HapticFeedback.light()
            isPresented = true
        }
    }
}

extension View {
    func stickerSheetOnTap(sticker: BubbleContent.Sticker, isMine: Bool, senderName: String? = nil,
                           isEnabled: Bool = true) -> some View {
        modifier(StickerSheetOnTap(sticker: sticker, isMine: isMine, senderName: senderName, isEnabled: isEnabled))
    }
}
