import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Le fond du fil, choisi par le lecteur (#10631, spec §§ 5.4, 8.2)
//
// Sans choix, et pour tout ce qui ne se lit pas : le fond signature du TYPE de la
// conversation (#24350, catalogue embarqué ⇒ premier rendu sans réseau), puis le
// dégradé `ConversationAnimatedBackground` seulement si ce modèle manque. Sinon : un
// modèle `AppearanceDesignView`, une couleur unie de la gamme, ou une photo de la
// conversation avec voile et flou. Le choix arrive de trois sources — la valeur de
// navigation, le choix local et l'écho d'un autre appareil — par le relais
// `ConversationAppearanceChange`. Le fond de TOUS (#26356), lui, est à la conversation :
// il ne se peint que sans choix à moi. Une tuile droite DÉRIVE sous le fil (#24363) : la
// liste écrit sa course dans `drift`, la couche UIKit du motif la suit sans qu'aucun
// body ne se réévalue ; « Réduire les animations » la garde fixe.

struct ConversationBackgroundView: View {
    let conversationId: String
    let signature: ConversationBackgroundConfig
    let sharedBackground: SharedConversationBackground?
    /// La pièce jointe d'un identifiant, parmi les messages déjà chargés du fil (jamais un chargement).
    let knownAttachment: (String) -> MeeshyMessageAttachment?
    /// La course que la liste du fil écrit à chaque image (`ThreadBackdropDepth`) ; `nil` : le fond reste fixe.
    let drift: AppearanceTileDriftSource?

    @State private var appearance: ConversationAppearance?
    @State private var photo: ConversationBackgroundPhoto?
    /// Les pièces disparues, refusées ou chiffrées sans clé : le fond du type les remplace. Un verdict tardif
    /// nomme SA pièce, il ne touche pas le fond qui l'a remplacée.
    @State private var unreadablePieces: Set<String> = []
    /// Suivi en direct par la politique média (#9880) : l'économie d'énergie ou une chaleur sérieuse fige la couche Lottie sur-le-champ.
    @State private var decorationSuspended = !MediaPolicyMonitor.shared.policy.animatesDecoration
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    /// #16264 — le fond d'un pack non embarqué se repeint dès son contrat arrivé.
    @StateObject private var servedAppearance = ServedAppearanceRefresh()
    @State private var firstRender = ConversationFirstRenderMark()

    init(
        conversationId: String,
        initialAppearance: ConversationAppearance?,
        sharedBackground: SharedConversationBackground?,
        signature: ConversationBackgroundConfig,
        knownAttachment: @escaping (String) -> MeeshyMessageAttachment? = { _ in nil },
        drift: AppearanceTileDriftSource? = nil
    ) {
        self.conversationId = conversationId
        self.sharedBackground = sharedBackground
        self.signature = signature
        self.knownAttachment = knownAttachment
        self.drift = drift
        _appearance = State(initialValue: ConversationAppearanceChange.latest(for: conversationId) ?? initialAppearance)
    }

    private var isDark: Bool { signature.isDarkMode }

    private var elected: ConversationBackground {
        ConversationBackgroundResolution.elected(appearance, shared: sharedBackground)
    }

    /// Le fond choisi, avant le verdict de sa pièce.
    private var chosen: ConversationBackgroundResolution {
        ConversationBackgroundResolution.resolve(appearance, shared: sharedBackground, conversationType: signature.conversationType, isDark: isDark)
    }

    private var resolution: ConversationBackgroundResolution {
        let chosen = self.chosen
        guard let piece = chosen.attachmentId, unreadablePieces.contains(piece) else { return chosen }
        return ConversationBackgroundResolution.typeSignature(signature.conversationType)
    }

    /// La source de dérive que le motif suit : aucune sous « Réduire les animations ».
    private var motifDrift: AppearanceTileDriftSource? {
        ThreadBackdropDepth.drift(drift, reduceMotion: MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion))
    }

    var body: some View {
        let _ = firstRender.begin()
        content
            .onAppear { firstRender.end() }
            .animation(.easeInOut(duration: 0.18), value: resolution)
            // Le store relaie depuis son acteur : l'état de la vue ne se touche que sur le fil principal.
            .onReceive(NotificationCenter.default.publisher(for: ConversationAppearanceChange.notification).receive(on: DispatchQueue.main)) { note in
                guard let changed = ConversationAppearanceChange.appearance(in: note, for: conversationId) else { return }
                appearance = changed
            }
            // Un nouveau choix redemande sa pièce, qu'il vienne de moi ou de tous.
            .adaptiveOnChange(of: elected) { _, _ in unreadablePieces.removeAll() }
            .onReceive(MediaPolicyMonitor.shared.$policy.dropFirst().receive(on: DispatchQueue.main)) { policy in
                decorationSuspended = !policy.animatesDecoration
            }
            .task(id: elected) { await loadServedWallpaper() }
    }

    private func loadServedWallpaper() async {
        guard ConversationBackgroundResolution.needsServedWallpaper(appearance, shared: sharedBackground),
              case .design(let pack, _) = elected else { return }
        await ServedAppearanceStore.shared.prepare(domain: .wallpaper, slug: pack)
    }

    @ViewBuilder private var content: some View {
        switch resolution {
        case .signature:
            ConversationAnimatedBackground(config: signature)
                .equatable()
        case .design(let design):
            AppearanceDesignView(
                design: design,
                isDark: isDark,
                accentHex: ConversationBackgroundResolution.effectiveAccentHex(appearance, computedHex: signature.accentHex, isDark: isDark),
                drift: motifDrift
            )
            .equatable()
            .overlay {
                if let lottie = design.lottie {
                    PackLottieLayer(
                        ref: lottie,
                        animates: ConversationBackgroundResolution.animatesLottieLayer(appearance, lowPowerMode: decorationSuspended),
                        contentMode: .fill
                    )
                }
            }
            .clipped()
            .ignoresSafeArea()
            .accessibilityHidden(true)
        case .solid(let hex):
            Color(hex: hex)
                .ignoresSafeArea()
                .accessibilityHidden(true)
        case .photo(let attachmentId, let veil, let blur):
            photoLayer(attachmentId: attachmentId, veil: veil, blur: blur)
        case .video(let attachmentId, let veil, let blur):
            ConversationBackgroundVideoLayer(
                attachmentId: attachmentId,
                veil: ConversationBackgroundResolution.effectiveVeil(veil, reduceTransparency: reduceTransparency),
                blur: blur,
                isDark: isDark,
                isStill: decorationSuspended,
                knownAttachment: knownAttachment,
                onImageFailure: { settleFailedLoad(attachmentId: attachmentId) },
                onUnreadable: { unreadablePieces.insert(attachmentId) }
            )
            .id(attachmentId)
        }
    }

    private func photoLayer(attachmentId: String, veil: Double, blur: Int) -> some View {
        ZStack {
            MeeshyColors.backgroundPrimary(isDark: isDark)
            if let photo {
                // La photo REMPLIT le cadre proposé sans l'agrandir : un `scaledToFill` posé à même le
                // ZStack lui donnerait la taille de l'image, et le fil se décalerait avec lui.
                Color.clear
                    .overlay {
                        ProgressiveCachedImage(
                            thumbHash: photo.thumbHash,
                            thumbnailUrl: photo.thumbnailUrl,
                            fullUrl: photo.fullUrl,
                            autoLoad: true,
                            onFullImageFailure: { settleFailedLoad(attachmentId: attachmentId) }
                        ) {
                            Color.clear
                        }
                        .scaledToFill()
                        .blur(radius: CGFloat(blur))
                    }
                    .clipped()
            }
            MeeshyColors.backgroundPrimary(isDark: isDark)
                .opacity(ConversationBackgroundResolution.effectiveVeil(veil, reduceTransparency: reduceTransparency))
        }
        .ignoresSafeArea()
        .accessibilityHidden(true)
        .task(id: attachmentId) {
            if ConversationBackgroundPhotoVerdict.source(for: knownAttachment(attachmentId)) == .needsDeviceKey {
                photo = nil
                unreadablePieces.insert(attachmentId)
                return
            }
            photo = ConversationBackgroundPhoto.resolve(
                attachmentId: attachmentId,
                known: knownAttachment(attachmentId),
                remembered: ConversationBackgroundPhotoMemory().photo(for: attachmentId),
                serverOrigin: MeeshyConfig.shared.serverOrigin
            )
        }
    }

    /// Une panne passagère garde la dernière image ; seule une pièce disparue, refusée ou chiffrée
    /// rend Signature.
    private func settleFailedLoad(attachmentId: String) {
        Task {
            guard await ConversationBackgroundPhotoProbe.live.fallsBackToSignature(attachmentId: attachmentId) else { return }
            unreadablePieces.insert(attachmentId)
        }
    }
}
