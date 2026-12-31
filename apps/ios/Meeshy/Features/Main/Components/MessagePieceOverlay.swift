import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - L'aperçu d'UNE pièce d'un message (#9907)

/// **L'appui long sur une tuile montre CETTE pièce seule, avec le défilement
/// vers les autres pièces du message**.
///
/// L'aperçu du message entier (`MessageOverlayMenu`) montrait la grille — quatre
/// images au plus, sans « +N », non navigable — et son menu agissait sur le
/// message. Ici :
/// - la pièce pressée s'ouvre à SON ratio, sans étirement ni rognure
///   (`MessagePieceTarget.fittedSize`) ;
/// - un défilement horizontal mène aux autres pièces, avec « 3/7 » ;
/// - la pièce AFFICHÉE est la cible de la bande de réactions et du menu : le
///   défilement réécrit `focusedPieceId`, que l'hôte lit pour ses actions ;
/// - « Tout le message » rend l'aperçu du message entier (`focusedPieceId = nil`).
///
/// Une pièce protégée (vue unique, flou, chiffrement) se montre masquée, sans
/// réaction ni sortie : l'appui long ne dévoile pas ce que le fil retient.
struct MessagePieceOverlay: View {
    @State private var delayed = DelayedActions()
    let message: Message
    let accentHex: String
    @Binding var focusedPieceId: String?
    @Binding var isPresented: Bool
    /// La suppression SERVEUR (`MessageMenuContext.canDeleteOnServer`).
    var canDelete: Bool = false
    /// Le verdict `forward` de la loi (`MessageMenuContext.canForward`).
    var canForward: Bool = true
    /// Les verdicts `canReply` et `canReact` de la loi (`MessageMenuContext`).
    var canReply: Bool = true
    var canReact: Bool = true
    /// Le Kernel est disponible (`MessageMenuContext.offersKernel`, #22453).
    var offersKernel: Bool = false
    /// Réagir à la pièce affichée. `nil` ⇒ pas de bande (loi 4).
    var onReact: ((MessageAttachment, String) -> Void)? = nil
    /// Les actions du menu, rendues à l'hôte avec la pièce affichée.
    var onAction: ((PrimaryAction, MessageAttachment) -> Void)? = nil

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// Les marges de la fenêtre (#25187) : ce corps vit sous `.ignoresSafeArea()`, son lecteur rend zéro.
    @Environment(\.sceneSafeAreaInsets) private var sceneSafeAreaInsets
    @State private var selection: String
    @State private var isVisible = false
    @State private var topEmojis: [String]
    /// La pièce dont la suppression attend sa confirmation — action
    /// destructive, jamais directe (feedback device 2026-07-14).
    @State private var pendingDeletion: MessageAttachment?

    private static let sidePadding: CGFloat = MeeshySpacing.lg
    private static let emojiBarHeight: CGFloat = 52
    private static let positionChipHeight: CGFloat = 28
    private static let stackSpacing: CGFloat = MeeshySpacing.md

    init(message: Message,
         accentHex: String,
         focusedPieceId: Binding<String?>,
         isPresented: Binding<Bool>,
         canDelete: Bool = false,
         canForward: Bool = true,
         canReply: Bool = true,
         canReact: Bool = true,
         offersKernel: Bool = false,
         onReact: ((MessageAttachment, String) -> Void)? = nil,
         onAction: ((PrimaryAction, MessageAttachment) -> Void)? = nil) {
        self.message = message
        self.accentHex = accentHex
        self._focusedPieceId = focusedPieceId
        self._isPresented = isPresented
        self.canDelete = canDelete
        self.canForward = canForward
        self.canReply = canReply
        self.canReact = canReact
        self.offersKernel = offersKernel
        self.onReact = onReact
        self.onAction = onAction
        let start = focusedPieceId.wrappedValue ?? MessagePieceTarget.pieces(of: message).first?.id ?? ""
        self._selection = State(initialValue: start)
        self._topEmojis = State(initialValue: EmojiUsageTracker.topEmojis(count: 20, defaults: MessageOverlayMenu.defaultEmojis))
    }

    private var pieces: [MessageAttachment] { MessagePieceTarget.pieces(of: message) }

    private var current: MessageAttachment? {
        pieces.first { $0.id == selection } ?? pieces.first
    }

    private func isProtected(_ piece: MessageAttachment) -> Bool {
        MessagePieceTarget.isProtected(piece, in: message)
    }

    private func menuContext(for piece: MessageAttachment) -> MessagePieceMenu.Context {
        MessagePieceMenu.Context(
            isProtected: isProtected(piece),
            exits: message.exitOffer,
            canDelete: canDelete,
            canForward: canForward,
            canReply: canReply,
            canReact: canReact,
            offersKernel: offersKernel
        )
    }

    private var actions: [PrimaryAction] {
        guard let current else { return [.wholeMessage] }
        return MessagePieceMenu.actions(menuContext(for: current))
    }

    private var offersReaction: Bool {
        guard let current, onReact != nil, MessagePieceTarget.isTile(current) else { return false }
        return AttachmentReactionOffer.offersReaction(surface: .fullscreen, attachment: current, hasHandler: true)
            && MessagePieceMenu.offersReaction(menuContext(for: current))
    }

    var body: some View {
        GeometryReader { geometry in
            let stage = stageSize(in: geometry)
            ZStack {
                dimBackground
                VStack(spacing: Self.stackSpacing) {
                    if offersReaction {
                        emojiBar(width: geometry.size.width - 2 * Self.sidePadding)
                    }
                    pager(stage: stage)
                    positionChip
                    MessageActionsMenu(actions: actions, accentHex: accentHex, onSelect: { action in
                        guard let current else { return }
                        handle(action, on: current)
                    })
                }
                .padding(.horizontal, Self.sidePadding)
                .scaleEffect(isVisible ? 1 : 0.94)
                .opacity(isVisible ? 1 : 0)
            }
        }
        .ignoresSafeArea()
        .accessibilityAddTraits(.isModal)
        .dismissOnEscape { dismiss() }
        .adaptiveOnChange(of: selection) { oldValue, newValue in
            focusedPieceId = newValue
            releaseVideo(of: oldValue)
        }
        .onDisappear { releaseVideo(of: selection) }
        .confirmationDialog(
            String(localized: "message-more.media.title", defaultValue: "Ce média", bundle: .main),
            isPresented: Binding(get: { pendingDeletion != nil }, set: { if !$0 { pendingDeletion = nil } }),
            titleVisibility: .visible,
            presenting: pendingDeletion
        ) { piece in
            Button(String(localized: "action.delete_media", defaultValue: "Supprimer le média", bundle: .main), role: .destructive) {
                onAction?(.deletePiece, piece)
                dismiss()
            }
            Button(String(localized: "common.cancel", defaultValue: "Annuler", bundle: .main), role: .cancel) {}
        }
        .onAppear {
            withAnimation(reduceMotion ? nil : .spring(response: 0.38, dampingFraction: 0.82)) {
                isVisible = true
            }
        }
    }

    // MARK: - La scène

    /// La boîte où la pièce s'inscrit : toute la largeur utile, et la hauteur
    /// que laissent la bande, l'indicateur et le menu.
    private func stageSize(in geometry: GeometryProxy) -> CGSize {
        let width = min(geometry.size.width - 2 * Self.sidePadding, 440)
        let menuHeight = MessageActionsMenu.estimatedSize(actionCount: actions.count).height
        let chrome = (offersReaction ? Self.emojiBarHeight + Self.stackSpacing : 0)
            + Self.positionChipHeight + Self.stackSpacing
            + menuHeight + Self.stackSpacing
        let safe = MessageOverlayMenu.safeInsets(reader: geometry.safeAreaInsets, window: WindowInsets(published: sceneSafeAreaInsets))
        let available = geometry.size.height
            - chrome - Self.clearance(of: safe)
        return CGSize(width: max(0, width), height: max(160, min(width * 1.3, available)))
    }

    /// Ce que la pile laisse libre : elle est CENTRÉE, donc la plus grande marge vaut des deux côtés. Sous
    /// `ignoresSafeArea` le lecteur de géométrie rend des marges nulles, et la bande d'émojis passait sous l'encoche.
    static func clearance(of safe: EdgeInsets) -> CGFloat {
        2 * (max(safe.top, safe.bottom) + MeeshySpacing.sm)
    }

    private func pager(stage: CGSize) -> some View {
        TabView(selection: $selection) {
            ForEach(pieces) { piece in
                MessagePiecePage(
                    piece: piece,
                    isProtected: isProtected(piece),
                    isShown: piece.id == selection,
                    accentHex: accentHex,
                    size: MessagePieceTarget.fittedSize(
                        ratio: OverlayPreviewMediaLayout.aspectRatio(of: piece), in: stage)
                )
                .frame(width: stage.width, height: stage.height)
                .contentShape(Rectangle())
                // Un toucher sur la scène ne referme pas l'aperçu : il est la
                // pièce, pas le voile.
                .onTapGesture {}
                .tag(piece.id)
            }
        }
        .tabViewStyle(.page(indexDisplayMode: .never))
        .frame(width: stage.width, height: stage.height)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(current.map(spokenPosition(of:)) ?? "")
        .accessibilityAdjustableAction { direction in
            let step = direction == .increment ? 1 : -1
            guard let next = MessagePieceTarget.neighbour(of: selection, step: step, in: message) else { return }
            withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.25)) { selection = next }
        }
    }

    /// **La position : les points du carrousel, le point allongé à la pièce
    /// visible** (#18824) ; au-delà de sept pièces, le compteur « 3/9 ».
    @ViewBuilder
    private var positionChip: some View {
        if CarouselPageDots.showsDots(count: pieces.count), let index = MessagePieceTarget.index(of: selection, in: message) {
            CarouselPageDotsView(count: pieces.count, current: index, accentHex: accentHex) { page in
                withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.25)) { selection = pieces[page].id }
            }
            .frame(minHeight: Self.positionChipHeight)
            .accessibilityHidden(true)
        } else if pieces.count > 1, let index = MessagePieceTarget.index(of: selection, in: message) {
            Text(verbatim: MessagePieceTarget.position(index: index, count: pieces.count))
                .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold).monospacedDigit())
                .foregroundStyle(.white)
                .padding(.horizontal, MeeshySpacing.smPlus)
                .frame(minHeight: Self.positionChipHeight)
                .adaptiveGlass(in: Capsule())
                .accessibilityHidden(true)
                .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: index)
        }
    }

    private func emojiBar(width: CGFloat) -> some View {
        EmojiReactionPicker(
            quickEmojis: topEmojis,
            style: .dark,
            scrollable: true,
            chrome: .none,
            onReact: { emoji in
                guard let current else { return }
                EmojiUsageTracker.recordUsage(emoji: emoji)
                onReact?(current, emoji)
                dismiss()
            }
        )
        .frame(maxWidth: MessageOverlayMenu.emojiBandWidth(available: width))
        .frame(height: Self.emojiBarHeight)
    }

    private var dimBackground: some View {
        LongPressVeil(visibility: isVisible ? 1 : 0, onDismiss: dismiss)
            .animation(.easeOut(duration: 0.24), value: isVisible)
    }

    // MARK: - Les actions

    private func handle(_ action: PrimaryAction, on piece: MessageAttachment) {
        guard action != .wholeMessage else {
            // Le message entier : l'hôte remonte l'aperçu du message.
            withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.2)) { focusedPieceId = nil }
            return
        }
        guard action != .deletePiece else {
            pendingDeletion = piece
            return
        }
        onAction?(action, piece)
        dismiss()
    }

    private func dismiss() {
        withAnimation(reduceMotion ? nil : .spring(response: 0.3, dampingFraction: 0.9)) {
            isVisible = false
        }
        delayed.run(after: .milliseconds(220)) {
            isPresented = false
        }
    }

    /// La vidéo quittée (page tournée, aperçu fermé) libère son lecteur.
    private func releaseVideo(of pieceId: String) {
        guard let piece = pieces.first(where: { $0.id == pieceId }), piece.type == .video else { return }
        SharedAVPlayerManager.shared.releaseInline(urlString: piece.fileUrl)
    }

    private func spokenPosition(of piece: MessageAttachment) -> String {
        guard let index = MessagePieceTarget.index(of: piece.id, in: message) else { return "" }
        let position = MediaPieceSpeech.position(kind: MediaKindLabel.kind(for: piece.type), index: index, count: pieces.count)
        return isProtected(piece) ? "\(position), \(ProtectedVeilAffordance.hiddenLabel)" : position
    }
}

// MARK: - Une page de l'aperçu

/// Une pièce, à son ratio, dans la boîte de la scène. Une pièce protégée ne
/// charge aucun pixel : la tuile masquée, comme dans l'aperçu du message.
private struct MessagePiecePage: View {
    let piece: MessageAttachment
    let isProtected: Bool
    /// La page visible lit sa vidéo ; les voisines gardent leur affiche.
    let isShown: Bool
    let accentHex: String
    let size: CGSize

    @Environment(\.displayScale) private var displayScale

    /// La forme qui couvre l'aperçu, posée sur l'image que la case touchée montrait déjà (#26656).
    private var imageSource: FeedImageSource {
        FeedImageSource.of(piece, targetWidthPx: Int((size.width * displayScale).rounded())).coveredFromDevice(piece)
    }

    var body: some View {
        content
            .frame(width: size.width, height: size.height)
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous))
            .shadow(color: .black.opacity(0.3), radius: 18, y: 8)
    }

    @ViewBuilder
    private var content: some View {
        if isProtected {
            MaskedMediaTile()
        } else if !MessagePieceTarget.isTile(piece) {
            AttachmentCard(facts: AttachmentCardFacts(piece), accentColor: accentHex)
        } else if piece.type == .video, isShown {
            VideoAvailabilityResolver(attachment: piece) { availability, onDownload in
                MeeshyVideoPlayer(
                    attachment: piece,
                    style: .inline,
                    controls: .inlineMinimal,
                    accentColor: accentHex,
                    frame: .bubble,
                    availability: availability,
                    surfaceTapExpands: false,
                    onDownload: onDownload
                )
            }
        } else if piece.type == .video {
            ConversationVideoPoster(attachment: piece, accentHex: accentHex, playButtonDiameter: 64)
        } else {
            AnimatedAttachmentImage(mimeType: piece.mimeType, fileUrl: piece.fileUrl,
                                    pointSize: max(size.width, size.height),
                                    byteSize: piece.fileSize, contentMode: .fit) {
                ProgressiveCachedImage(thumbHash: piece.thumbHash, source: imageSource, targetSize: size) {
                    Color(hex: piece.thumbnailColor).opacity(0.3)
                }
                .aspectRatio(contentMode: .fit)
            }
        }
    }
}
