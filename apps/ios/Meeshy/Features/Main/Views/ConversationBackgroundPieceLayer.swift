import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

// MARK: - La pièce d'un fond, peinte sous le fil (#10631, #26356)
//
// Une photo, ou une petite vidéo muette en boucle au-dessus de son image fixe. Quand elle tourne et quand elle se
// télécharge se décident ICI (SDK Purity) ; la surface vidéo est un atome du SDK (`SilentLoopingVideoView`). Une seule
// couche par fil, montée par `ConversationBackgroundView` sous l'identité de sa pièce.

struct ConversationBackgroundPieceLayer: View {
    let attachmentId: String
    let isVideo: Bool
    /// Déjà réglé sur « Réduire la transparence ».
    let veil: Double
    let blur: Int
    let isDark: Bool
    /// L'économie d'énergie ou la chaleur fige le décor ; une vignette n'est jamais qu'une image.
    let isStill: Bool
    /// La taille peinte ; sans elle, la fenêtre.
    var size: CGSize?
    let knownAttachment: (String) -> MeeshyMessageAttachment?
    /// La pièce a disparu, m'est refusée, ou se lit avec une clé que l'appareil n'a pas.
    let onUnreadable: () -> Void

    @State private var picture = ConversationBackgroundPicture()
    @State private var film: URL?
    @State private var network = NetworkConditionMonitor.shared.condition
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    /// Ce qui redonne une chance à ce qui manque : le réseau revenu, la vidéo de nouveau admise à tourner.
    private nonisolated struct Occasion: Equatable {
        let network: NetworkCondition
        let plays: Bool
    }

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
            // La pièce REMPLIT le cadre proposé sans l'agrandir : un `scaledToFill` posé à même le
            // ZStack lui donnerait la taille de l'image, et le fil se décalerait avec lui.
            Color.clear
                .overlay { content.blur(radius: CGFloat(blur)) }
                .clipped()
            MeeshyColors.backgroundPrimary(isDark: isDark)
                .opacity(veil)
        }
        .accessibilityHidden(true)
        .onReceive(NetworkConditionMonitor.shared.$condition.dropFirst().receive(on: DispatchQueue.main)) { network = $0 }
        .task(id: Occasion(network: network, plays: plays)) { await load() }
    }

    /// L'image tient la place d'une vidéo tant que son fichier n'est pas là, et quand il ne vient pas.
    private var content: some View {
        ZStack {
            if let photo = picture.photo {
                ProgressiveCachedImage(
                    thumbHash: photo.thumbHash,
                    thumbnailUrl: photo.thumbnailUrl,
                    fullUrl: photo.fullUrl,
                    autoLoad: true,
                    targetSize: size ?? DeviceLayout.windowSize,
                    onFullImageFailure: { settleFailedPicture() },
                    reloadToken: picture.attempt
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

    private func load() async {
        let known = knownAttachment(attachmentId)
        guard ConversationBackgroundPhotoVerdict.source(for: known) == .clear else { return onUnreadable() }
        let remembered = ConversationBackgroundPhotoMemory().photo(for: attachmentId)
        if isVideo, film == nil, plays {
            film = ConversationBackgroundFilm.onDevice([known?.fileUrl, remembered?.fullUrl])
        }
        let first = ConversationBackgroundPhoto.firstPaint(
            known: known.map { ConversationBackgroundPhoto($0).picture(isVideo: isVideo) },
            remembered: remembered?.picture(isVideo: isVideo),
            now: Date(),
            isOnDevice: ConversationBackgroundPhoto.isOnDevice
        )
        guard picture.open(first) || wantsFilm(byteSize: known?.fileSize) else { return }
        await refresh()
    }

    /// Une vidéo ne se télécharge que pour tourner, et quand le réglage de téléchargement l'admet sur ce réseau.
    private func wantsFilm(byteSize: Int?) -> Bool {
        isVideo && film == nil && plays && MediaDownloadPolicyEngine.shouldAutoDownload(
            kind: .video, condition: network, prefs: MediaDownloadPreferencesStore.shared.preferences, byteSize: byteSize
        )
    }

    private func refresh() async {
        let answer = await ConversationBackgroundPieces.refresh(attachmentId, isVideo: isVideo)
        guard !Task.isCancelled else { return }
        switch answer {
        case .gone:
            onUnreadable()
        case .unavailable:
            picture.unanswered(lastResort)
        case .fresh(let piece):
            picture.served(piece.photo.picture(isVideo: isVideo))
            guard wantsFilm(byteSize: piece.byteSize),
                  let downloaded = await ConversationBackgroundFilm.download(piece.photo.fullUrl) else { return }
            film = downloaded
        }
    }

    private func settleFailedPicture() {
        guard picture.failed() else { return }
        Task { await refresh() }
    }

    /// Sans fiche : l'adresse connue de l'appareil, sinon la route qui vérifie l'appartenance.
    private var lastResort: ConversationBackgroundPhoto {
        let known = knownAttachment(attachmentId)
        let remembered = ConversationBackgroundPhotoMemory().photo(for: attachmentId)
        let serverOrigin = MeeshyConfig.shared.serverOrigin
        return isVideo
            ? .still(attachmentId: attachmentId, known: known, remembered: remembered, serverOrigin: serverOrigin)
            : .resolve(attachmentId: attachmentId, known: known, remembered: remembered, serverOrigin: serverOrigin)
    }
}
