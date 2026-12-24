import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

// MARK: - La vidéo d'un fond (#26356)
//
// Quand elle tourne, quand elle se télécharge et ce qui se montre en attendant se décident
// ICI (SDK Purity) ; la surface muette et en boucle est un atome du SDK
// (`SilentLoopingVideoView`). Une seule vidéo par fil, montée par `ConversationBackgroundView`.

nonisolated enum ConversationBackgroundVideoLaw {
    /// La vidéo tourne ; sinon elle reste sur une image fixe. `badCellular` dit aussi l'économie de données.
    static func plays(decorationAllowed: Bool, reduceMotion: Bool, network: NetworkCondition) -> Bool {
        decorationAllowed && !reduceMotion && network != .badCellular
    }
}

/// Le fichier d'une vidéo de fond, dans le cache média de l'appareil : téléchargé une fois, puis lu sans réseau.
nonisolated enum ConversationBackgroundFilm {
    static func onDevice(_ addresses: [String?]) -> URL? {
        addresses.compactMap { $0 }.compactMap(resolved).compactMap(kept).first
    }

    static func download(_ address: String) async -> URL? {
        guard let remote = resolved(address) else { return nil }
        return await CacheCoordinator.videoLocalFileURLAwait(for: remote)
    }

    private static func resolved(_ address: String) -> URL? {
        address.isEmpty ? nil : MeeshyConfig.resolveMediaURL(address)
    }

    private static func kept(_ url: URL) -> URL? {
        guard url.isFileURL else { return CacheCoordinator.videoLocalFileURL(for: url.absoluteString) }
        return FileManager.default.fileExists(atPath: url.path) ? url : nil
    }
}

struct ConversationBackgroundVideoLayer: View {
    let attachmentId: String
    /// Déjà réglé sur « Réduire la transparence ».
    let veil: Double
    let blur: Int
    let isDark: Bool
    /// L'économie d'énergie ou la chaleur fige le décor.
    let isStill: Bool
    let knownAttachment: (String) -> MeeshyMessageAttachment?
    let onImageFailure: () -> Void
    /// La pièce a disparu, m'est refusée, ou se lit avec une clé que l'appareil n'a pas.
    let onUnreadable: () -> Void

    @State private var still: ConversationBackgroundPhoto?
    @State private var film: URL?
    @State private var network = NetworkConditionMonitor.shared.condition
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    private var plays: Bool {
        ConversationBackgroundVideoLaw.plays(
            decorationAllowed: !isStill,
            reduceMotion: MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion),
            network: network
        )
    }

    var body: some View {
        ZStack {
            MeeshyColors.backgroundPrimary(isDark: isDark)
            // Comme une photo, la vidéo REMPLIT le cadre proposé sans l'agrandir.
            Color.clear
                .overlay { picture.blur(radius: CGFloat(blur)) }
                .clipped()
            MeeshyColors.backgroundPrimary(isDark: isDark)
                .opacity(veil)
        }
        .ignoresSafeArea()
        .accessibilityHidden(true)
        .onReceive(NetworkConditionMonitor.shared.$condition.dropFirst().receive(on: DispatchQueue.main)) { network = $0 }
        .task(id: network) { await load() }
    }

    /// L'image fixe dessous : elle tient la place tant que le fichier n'est pas là, et quand il ne vient pas.
    private var picture: some View {
        ZStack {
            if let still {
                ProgressiveCachedImage(
                    thumbHash: still.thumbHash,
                    thumbnailUrl: nil,
                    fullUrl: still.fullUrl,
                    autoLoad: true,
                    onFullImageFailure: onImageFailure
                ) {
                    Color.clear
                }
                .scaledToFill()
            }
            if let film {
                SilentLoopingVideoView(fileURL: film, plays: plays)
            }
        }
    }

    /// Déjà sur l'appareil, elle se lit aussitôt, hors ligne compris ; sinon elle se télécharge quand le réglage de
    /// téléchargement des vidéos l'admet sur ce réseau. L'adresse d'une pièce échoit : elle se redemande à la
    /// passerelle, qui rejoue l'appartenance.
    private func load() async {
        guard film == nil else { return }
        let known = knownAttachment(attachmentId)
        guard ConversationBackgroundPhotoVerdict.source(for: known) == .clear else { return onUnreadable() }
        let memory = ConversationBackgroundPhotoMemory()
        let remembered = memory.photo(for: attachmentId)
        still = ConversationBackgroundPhoto.still(
            attachmentId: attachmentId, known: known, remembered: remembered, serverOrigin: MeeshyConfig.shared.serverOrigin
        )
        if let kept = ConversationBackgroundFilm.onDevice([known?.fileUrl, remembered?.fullUrl]) {
            film = kept
            return
        }
        guard MediaDownloadPolicyEngine.shouldAutoDownload(
            kind: .video, condition: network, prefs: MediaDownloadPreferencesStore.shared.preferences, byteSize: known?.fileSize
        ) else { return }
        switch await ComposerFileAddress.ask(attachmentId) {
        case .gone:
            onUnreadable()
        case .unavailable:
            return
        case .fresh(let address):
            memory.remember(
                ConversationBackgroundPhoto(
                    thumbnailUrl: known?.thumbnailUrl ?? remembered?.thumbnailUrl,
                    fullUrl: address,
                    thumbHash: known?.thumbHash ?? remembered?.thumbHash
                ),
                for: attachmentId
            )
            film = await ConversationBackgroundFilm.download(address)
        }
    }
}
