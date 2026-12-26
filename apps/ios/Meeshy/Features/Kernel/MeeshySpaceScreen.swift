import MeeshySDK
import MeeshyUI
import SwiftUI

/// **L'espace Meeshy en plein écran, hors composition** (planche K4, #22820) : les puces, la grille du panneau, une
/// sélection numérotée, et ses quatre destinations. Toucher un média commence la sélection ; « Choisir » aussi.
struct MeeshySpaceScreen: View {
    let onClose: () -> Void
    @EnvironmentObject private var storyViewModel: StoryViewModel
    @Environment(\.routerCommands) private var router
    @StateObject private var taking: MeeshySpaceTaking
    @StateObject private var saver = MediaSaveCoordinator(exitGate: .open)
    /// Décidée une fois, à l'ouverture : des scènes apprises ensuite ajoutent leurs puces sans changer la page montrée.
    @State private var filter = MeeshySpaceFilter.shown(
        chosen: .scenes, among: MeeshySpaceScreen.filters(mediaLibrary: GatewayCapabilityMemory.shared.verdict(.mediaLibrary)))
    @State private var sent: SentPieces?
    @State private var composed: ShareComposeHandoffConsumer.PendingCompose?
    @State private var isPreparing = false
    @State private var mediaLibrary = GatewayCapabilityMemory.shared.verdict(.mediaLibrary)

    init(onClose: @escaping () -> Void, taking: @autoclosure @escaping () -> MeeshySpaceTaking = MeeshySpaceTaking()) {
        self.onClose = onClose
        _taking = StateObject(wrappedValue: taking())
    }

    init(onClose: @escaping () -> Void, taking: @autoclosure @escaping () -> MeeshySpaceTaking = MeeshySpaceTaking()) {
        self.onClose = onClose
        _taking = StateObject(wrappedValue: taking())
    }

    private struct SentPieces: Identifiable {
        let id = UUID()
        let incoming: ShareIncoming
    }

    /// Les puces de la planche K4 que la passerelle sert.
    static func filters(mediaLibrary: GatewayCapabilityVerdict) -> [MeeshySpaceFilter] {
        MeeshySpaceFilter.available(mediaLibrary: mediaLibrary).filter { [.scenes, .stories, .posts, .media, .audios].contains($0) }
    }

    private var filters: [MeeshySpaceFilter] { Self.filters(mediaLibrary: mediaLibrary) }

    var body: some View {
        let shown = MeeshySpaceFilter.shown(chosen: filter, among: filters)
        VStack(spacing: MeeshySpacing.sm) {
            header
            MeeshyChipRow(filters.map { MeeshyChip(id: $0.rawValue, title: $0.label) }, selection: [shown.rawValue],
                          label: MeeshySpaceFilter.rowLabel, surface: .theme, inset: MeeshySpacing.lg) { _, tapped in
                filter = MeeshySpaceFilter(rawValue: tapped) ?? .scenes
            }
            SourcesSheet(onPick: { taking.take($0) })
                .environment(\.composerMeeshyFilter, shown)
                .environment(\.composerSourcePieces, ComposerSourcePieces(
                    attached: taking.attached, remove: { taking.remove($0) }, onTake: { taking.note($0, mark: $1) },
                    onTakeFile: { taking.note($0, provenance: $1) }))
        }
        .safeAreaInset(edge: .bottom, spacing: 0) { exits }
        .background(Color(.systemBackground).ignoresSafeArea())
        .mediaSaveFlow(saver)
        .sheet(item: $sent) { pieces in shareSheet(pieces.incoming) }
        .fullScreenCover(item: $composed) { pending in
            ShareComposeDoor(pending: pending, storyViewModel: storyViewModel, onFinish: { composed = nil; close() })
        }
        .onDisappear { taking.cancel() }
        .modifier(MediaLibraryVerdictWatch(verdict: $mediaLibrary, reads: true))
    }

    // MARK: - L'en-tête : Fermer · Mon espace Meeshy · Choisir

    private var header: some View {
        HStack(spacing: MeeshySpacing.sm) {
            MeeshyGlassButton(systemImage: "xmark", label: String(localized: "common.close", defaultValue: "Fermer", bundle: .main),
                              size: .s36, action: close)
            Text(title)
                .font(.headline)
                .lineLimit(2)
                .minimumScaleFactor(0.8)
                .frame(maxWidth: .infinity)
                .accessibilityAddTraits(.isHeader)
            MeeshyButton(taking.isChoosing ? String(localized: "common.cancel", defaultValue: "Annuler", bundle: .main) : MeeshySpaceScreenCopy.choose,
                         kind: .glass, size: .s36) { taking.isChoosing ? taking.cancel() : taking.choose() }
                .accessibilityIdentifier("meeshySpace.choose")
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.top, MeeshySpacing.sm)
    }

    private var title: String {
        guard taking.isChoosing else { return MeeshySpaceScreenCopy.title }
        return taking.pieces.isEmpty ? MeeshySpaceScreenCopy.touchToChoose
            : MeeshySpaceScreenCopy.count(taking.pieces.count)
    }

    // MARK: - Les destinations

    @ViewBuilder private var exits: some View {
        let offered = taking.exits(offersKernel: KernelEntryAvailability.offersKeep(isRegistered: KernelEntryAvailability.accountIsRegistered),
                                   keepsLinks: KernelKeptAvailability.shared.verdict() == .served)
        if !offered.isEmpty {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: MeeshySpacing.sm) { buttons(offered) }
                ScrollView(.horizontal, showsIndicators: false) { HStack(spacing: MeeshySpacing.sm) { buttons(offered) } }
            }
            .padding(MeeshySpacing.lg)
            .frame(maxWidth: .infinity)
            .background(.bar)
        }
    }

    /// Les entrées se construisent ici, pas dans la fermeture du `ForEach` : iOS 26 l'appellerait hors du fil principal (#9456).
    private func buttons(_ offered: [MeeshySpaceExit]) -> some View {
        ForEach(offered.map { AsyncRenderRow(id: $0.id, content: button($0)) }, content: asyncRenderRowContent)
    }

    private func button(_ exit: MeeshySpaceExit) -> some View {
        MeeshyButton(MeeshySpaceScreenCopy.label(exit), systemImage: MeeshySpaceScreenCopy.symbol(exit),
                     kind: exit == .send ? .primary : .glass, size: .s44,
                     isPending: exit == .publish && isPreparing) { Task { await perform(exit) } }
            .accessibilityIdentifier("meeshySpace.exit.\(exit.rawValue)")
    }

    private func perform(_ exit: MeeshySpaceExit) async {
        switch exit {
        case .send:
            sent = SentPieces(incoming: taking.incoming)
        case .keep:
            switch taking.keep {
            case .files(let requests): await saver.keepInKernel(requests, source: .conversation)
            case .link(let mark): await saver.keepInKernel(mark)
            case nil: break
            }
        case .save:
            await taking.save(with: saver)
        case .publish:
            await publish()
        }
    }

    /// Le studio s'ouvre par la porte des pièces venues d'ailleurs : le format, l'audience et la légende s'y choisissent.
    private func publish() async {
        guard !isPreparing, let piece = taking.pieces.first else { return }
        isPreparing = true
        defer { isPreparing = false }
        guard let seed = await ComposerMediaSeeding.seed(forFile: piece.url, mimeType: piece.mimeType) else {
            FeedbackToastManager.shared.showError(SourcesJoining.failureMessage)
            return
        }
        taking.handOver()
        composed = ShareComposeHandoffConsumer.PendingCompose(shareId: piece.key, seed: seed,
                                                              servedTo: AuthManager.shared.currentUser?.id ?? "")
    }

    private func shareSheet(_ incoming: ShareIncoming) -> some View {
        ShareSheetView(
            subject: .incoming(incoming),
            actions: ShareSheetHostActions(onOpenConversation: { conversation in
                close()
                router.navigateToConversation(conversation)
            }),
            onDismiss: { sent = nil }
        )
        .onAppear { taking.handOver() }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }

    private func close() { onClose() }
}

extension ComposerMediaSeeding {
    /// Un fichier déjà sur l'appareil devient la graine du studio, par les trois branches des autres portes :
    /// une vidéo et un son restent des fichiers, une image se décode à 1080 px.
    @MainActor
    static func seed(forFile url: URL, mimeType: String) async -> StoryComposerSeed? {
        switch ComposableAttachment.form(mimeType: mimeType) {
        case .video: return StoryComposerSeed.video(copying: url, declaredMimeType: mimeType)
        case .audio: return StoryComposerSeed.audio(copying: url, declaredMimeType: mimeType)
        case .image:
            guard let data = try? Data(contentsOf: url, options: .mappedIfSafe),
                  let bitmap = await StoryMediaLoader.shared.loadImage(data: data, maxDimension: 1080) else { return nil }
            return StoryComposerSeed(payload: .image(bitmap), origin: StoryComposerSeed.Origin(fileURL: url, mimeType: mimeType))
        case nil: return nil
        }
    }
}

/// La porte de l'espace Meeshy, hors composition : le profil la montre à un compte.
struct MeeshySpaceDoor: View {
    let tint: Color
    @State private var isOpen = false

    var body: some View {
        if KernelEntryAvailability.accountIsRegistered {
            MeeshyButton(MeeshySpaceScreenCopy.title, systemImage: "square.grid.2x2", kind: .glass, size: .s44, width: .fill,
                         tint: tint) { isOpen = true }
                .accessibilityIdentifier("profile.meeshySpace")
                .fullScreenCover(isPresented: $isOpen) { MeeshySpaceScreen(onClose: { isOpen = false }) }
        }
    }
}

enum MeeshySpaceScreenCopy {
    static var title: String { String(localized: "meeshySpace.screen.title", defaultValue: "Mon espace Meeshy", bundle: .main) }
    static var choose: String { String(localized: "meeshySpace.screen.choose", defaultValue: "Choisir", bundle: .main) }
    static var touchToChoose: String { String(localized: "kernel.selection.empty", defaultValue: "Touche les éléments à choisir", bundle: .main) }
    static func count(_ count: Int) -> String {
        String(format: NSLocalizedString("conversation.selection.count", value: "%d sélectionnés", comment: ""), count)
    }

    static func label(_ exit: MeeshySpaceExit) -> String {
        switch exit {
        case .send: return String(localized: "common.send", defaultValue: "Envoyer", bundle: .main)
        case .publish: return String(localized: "composer.socle.publish", defaultValue: "Publier", bundle: .main)
        case .keep: return MessageActionVerb.keepInKernel.label
        case .save: return String(localized: "media.save.title", defaultValue: "Enregistrer", bundle: .main)
        }
    }

    static func symbol(_ exit: MeeshySpaceExit) -> String {
        switch exit {
        case .send: return "paperplane.fill"
        case .publish: return "square.and.pencil"
        case .keep: return MessageActionVerb.keepInKernel.symbol
        case .save: return "square.and.arrow.down"
        }
    }
}
