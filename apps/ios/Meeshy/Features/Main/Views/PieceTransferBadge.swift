import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - PieceTransferBadge — l'état de transfert d'une pièce, dessiné UNE fois (#25138)

/// L'anneau qu'une pièce porte pendant son transfert, le MÊME à l'envoi et au
/// téléchargement, en Bulles, en Focal et en Script. Il ne lit aucun registre :
/// il dessine le verdict de `PieceTransferLaw`, que lui remettent ses deux
/// observateurs — `DownloadBadgeView` (ce qui descend) et `PieceUploadBadge`
/// (ce qui monte). Toucher l'anneau annule, quand la loi le permet.
struct PieceTransferBadge: View {
    /// La place dont la pièce dispose : une vignette empile l'anneau et les
    /// octets, un lecteur vocal ou une carte document les aligne, la case « +N »
    /// ne garde que l'anneau (les octets restent dits à VoiceOver).
    /// `playControl` : l'anneau entoure le bouton lecture du lecteur, de ce
    /// diamètre, et le pourcentage s'écrit sous lui (#25460, `PieceUploadPlacement`).
    nonisolated enum Layout: Equatable, Sendable { case stacked, inline, ringOnly, playControl(diameter: CGFloat) }

    static let ringDiameter: CGFloat = 24

    let state: PieceTransferState
    let accent: Color
    var layout: Layout = .stacked
    var isCancellable: Bool = false
    var onCancel: () -> Void = {}

    var body: some View {
        if case .playControl(let diameter) = layout {
            if state != .idle {
                PlayControlUploadRing(state: state, accent: accent, diameter: diameter,
                                      isCancellable: isCancellable, onCancel: onCancel)
            }
        } else {
            badge
        }
    }

    @ViewBuilder
    private var badge: some View {
        switch state {
        case .idle:
            EmptyView()
        case .failed:
            plate { failedGlyph }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(PieceTransferCopy.accessibilityLabel(state, cancellable: false))
        case .preparing, .uploading, .downloading:
            inFlight
        }
    }

    @ViewBuilder
    private var inFlight: some View {
        if isCancellable {
            Button(action: onCancel) { plate { gauge } }
                .buttonStyle(.plain)
                .frame(minWidth: MeeshyControlSize.tapTarget, minHeight: MeeshyControlSize.tapTarget)
                .contentShape(Rectangle())
                .accessibilityLabel(PieceTransferCopy.accessibilityLabel(state, cancellable: true))
                .accessibilityValue(PieceTransferCopy.accessibilityValue(state))
                .accessibilityAddTraits(.updatesFrequently)
        } else {
            plate { gauge }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(PieceTransferCopy.accessibilityLabel(state, cancellable: false))
                .accessibilityValue(PieceTransferCopy.accessibilityValue(state))
                .accessibilityAddTraits(.updatesFrequently)
        }
    }

    private func plate<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        content()
            .padding(MeeshySpacing.xs)
            .background(RoundedRectangle(cornerRadius: MeeshyRadius.xs).fill(MeeshyColors.mediaScrim))
            .padding(MeeshySpacing.xs)
    }

    @ViewBuilder
    private var gauge: some View {
        switch layout {
        case .stacked:
            VStack(spacing: MeeshySpacing.xxs) {
                ring
                bytesLabel
            }
        case .inline:
            HStack(spacing: MeeshySpacing.xs) {
                ring
                bytesLabel
            }
        case .ringOnly, .playControl:
            ring
        }
    }

    private var fraction: Double { state.bytes?.fraction ?? 0 }

    private var ring: some View {
        ZStack {
            Circle()
                .stroke(Color.white.opacity(MeeshyOpacity.light), lineWidth: MeeshyBorder.strong)
            Circle()
                .trim(from: 0, to: fraction)
                .stroke(accent, style: StrokeStyle(lineWidth: MeeshyBorder.strong, lineCap: .round))
                .rotationEffect(.degrees(-90))
                .animation(.linear(duration: 0.2), value: fraction)
            ringCore
        }
        .frame(width: Self.ringDiameter, height: Self.ringDiameter)
    }

    /// Au cœur de l'anneau : le carré « arrêter » tant que rien n'est mesuré et
    /// que le toucher annule, le pourcentage dès qu'un octet a bougé.
    @ViewBuilder
    private var ringCore: some View {
        if let bytes = state.bytes, bytes.done > 0 {
            Text("\(bytes.percent)")
                .font(MeeshyFont.relative(7, weight: .bold, design: .monospaced))
                .foregroundStyle(Color.white)
        } else if isCancellable {
            RoundedRectangle(cornerRadius: 1.5)
                .fill(Color.white)
                .frame(width: 7, height: 7)
        }
    }

    @ViewBuilder
    private var bytesLabel: some View {
        if let bytes = state.bytes, bytes.total > 0 {
            Text(PieceTransferCopy.bytes(bytes))
                .font(MeeshyFont.relative(7, weight: .medium, design: .monospaced))
                .foregroundStyle(Color.white)
                .lineLimit(1)
                .minimumScaleFactor(0.5)
        }
    }

    private var failedGlyph: some View {
        Image(systemName: "exclamationmark.arrow.triangle.2.circlepath")
            .font(MeeshyFont.relative(MeeshyIconSize.sm, weight: .bold))
            .foregroundStyle(MeeshyColors.error)
            .frame(width: Self.ringDiameter, height: Self.ringDiameter)
    }
}

// MARK: - PieceUploadBadge — ce qui MONTE, observé par la seule pièce concernée

/// L'observateur d'envoi d'UNE pièce : il lit le registre d'envoi de sa bulle
/// (`\.pendingUploadProgress`, posé par la cellule du fil) et la progression de
/// SA pièce, et remet le verdict de la loi à `PieceTransferBadge`. Un tick ne
/// redessine que cette vue — ni la vignette, ni la bulle, ni les cases voisines.
///
/// Elle ne rend rien pour une pièce servie (non `file://`) : là, c'est
/// `DownloadBadgeView` qui parle, et les deux ne coexistent jamais.
struct PieceUploadBadge: View {
    let attachment: MessageAttachment
    let accentColor: String
    let messageDeliveryStatus: Message.DeliveryStatus
    var layout: PieceTransferBadge.Layout = .stacked

    @Environment(\.pendingUploadProgress) private var upload

    private var sendFailed: Bool { messageDeliveryStatus == .failed }

    var body: some View {
        if PieceTransferLaw.isLocalFile(attachment) {
            if let upload {
                PieceUploadGauge(
                    message: upload,
                    piece: upload.piece(for: PieceTransferLaw.uploadKey(of: attachment)),
                    sendFailed: sendFailed,
                    accent: Color(hex: accentColor),
                    layout: layout
                )
            } else {
                PieceTransferBadge(
                    state: PieceTransferLaw.state(isLocalFile: true, sendFailed: sendFailed, upload: nil, download: nil),
                    accent: Color(hex: accentColor),
                    layout: layout
                )
            }
        }
    }
}

private struct PieceUploadGauge: View {
    @ObservedObject var message: MessageUploadProgress
    @ObservedObject var piece: PieceUploadProgress
    let sendFailed: Bool
    let accent: Color
    let layout: PieceTransferBadge.Layout

    private var facts: PieceUploadFacts? {
        guard message.isActive else { return nil }
        return PieceUploadFacts(piece: piece.bytes, message: message.bytes, isCancellable: message.isCancellable)
    }

    var body: some View {
        let facts = facts
        let state = PieceTransferLaw.state(isLocalFile: true, sendFailed: sendFailed, upload: facts, download: nil)
        PieceTransferBadge(
            state: state,
            accent: accent,
            layout: layout,
            isCancellable: PieceTransferLaw.isCancellable(state, upload: facts),
            onCancel: { message.cancel() }
        )
        .animation(.easeInOut(duration: 0.15), value: state.isInFlight)
    }
}

/// L'anneau d'ENVOI d'une pièce qui n'est pas une vignette — lecteur vocal, carte
/// document — posé SUR elle, en ligne, au coin : la rangée ne change pas de hauteur
/// quand l'envoi commence ou finit.
struct PieceUploadOverlay: ViewModifier {
    let attachment: MessageAttachment
    let accentColor: String
    let deliveryStatus: Message.DeliveryStatus

    func body(content: Content) -> some View {
        content.overlay(alignment: .topTrailing) {
            PieceUploadBadge(
                attachment: attachment,
                accentColor: accentColor,
                messageDeliveryStatus: deliveryStatus,
                layout: .inline
            )
        }
    }
}

nonisolated extension MediaTileDownloadPlacement {
    /// Où se pose l'anneau d'ENVOI sur une case de grille : à la place du badge
    /// de téléchargement (les deux ne coexistent jamais), sauf sur une case qui
    /// porte le lecteur vidéo — son centre est le bouton lecture, son bas la
    /// barre de lecture, son coin haut-gauche les réactions.
    static func uploadAlignment(surface: Surface, overflowCount: Int, hostsVideoPlayer: Bool) -> Alignment {
        if overflowCount <= 0, hostsVideoPlayer { return .topTrailing }
        return resolve(surface: surface, overflowCount: overflowCount).alignment
    }

    static func uploadLayout(overflowCount: Int) -> PieceTransferBadge.Layout {
        overflowCount > 0 ? .ringOnly : .stacked
    }
}


// MARK: - PieceUploadPlacement — l'envoi d'une pièce se lit à UN endroit (#25460)

/// **Où se lit l'envoi d'une pièce** : sur son bouton LECTURE quand elle se joue
/// (vidéo, audio) et que son lecteur montre ce bouton, sinon là où paraîtrait son
/// bouton de téléchargement. Jamais aux deux, jamais ailleurs.
///
/// Le lecteur publie le cadre de son bouton (`MediaPlayControlAnchorKey`) : l'anneau
/// s'y pose exactement, sans que le SDK sache rien de l'envoi. Sans bouton visible
/// (lecture en cours, commandes masquées), l'anneau garde la place du
/// téléchargement, qui ne couvre pas l'image qui joue.
nonisolated enum PieceUploadPlacement: Equatable {
    case playControl(CGRect)
    case downloadSpot

    static func resolve(type: MessageAttachment.AttachmentType, playControl: CGRect?) -> PieceUploadPlacement {
        guard isPlayable(type), let rect = playControl, rect.width > 0, rect.height > 0 else { return .downloadSpot }
        return .playControl(rect)
    }

    static func isPlayable(_ type: MessageAttachment.AttachmentType) -> Bool {
        type == .video || type == .audio
    }

    /// L'anneau entoure le bouton sans le toucher : il en déborde de `ringGap` de chaque côté.
    static let ringGap: CGFloat = 3

    static func ringDiameter(control: CGRect) -> CGFloat {
        min(control.width, control.height) + 2 * ringGap
    }
}

/// Pose l'anneau d'ENVOI de la pièce sur son bouton lecture, ou, faute de bouton,
/// à la place du téléchargement (`fallback`).
struct PieceUploadOnPlayControl: ViewModifier {
    let attachment: MessageAttachment
    let accentColor: String
    let deliveryStatus: Message.DeliveryStatus
    let fallback: Alignment
    var fallbackLayout: PieceTransferBadge.Layout = .stacked

    func body(content: Content) -> some View {
        content.overlayPreferenceValue(MediaPlayControlAnchorKey.self) { anchors in
            GeometryReader { proxy in
                let control = anchors.last { $0.attachmentId == attachment.id }.map { proxy[$0.bounds] }
                switch PieceUploadPlacement.resolve(type: attachment.type, playControl: control) {
                case .playControl(let rect):
                    PieceUploadBadge(
                        attachment: attachment,
                        accentColor: accentColor,
                        messageDeliveryStatus: deliveryStatus,
                        layout: .playControl(diameter: PieceUploadPlacement.ringDiameter(control: rect))
                    )
                    .position(x: rect.midX, y: rect.midY)
                case .downloadSpot:
                    PieceUploadBadge(
                        attachment: attachment,
                        accentColor: accentColor,
                        messageDeliveryStatus: deliveryStatus,
                        layout: fallbackLayout
                    )
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: fallback)
                }
            }
        }
    }
}

/// L'anneau d'envoi posé AUTOUR du bouton lecture : il ne prend aucun toucher (le
/// bouton reste celui qui lit), le pourcentage s'écrit sous le bouton, dans une
/// petite capsule, et VoiceOver en garde l'annulation.
struct PlayControlUploadRing: View {
    let state: PieceTransferState
    let accent: Color
    let diameter: CGFloat
    let isCancellable: Bool
    let onCancel: () -> Void

    private var fraction: Double { state.bytes?.fraction ?? 0 }
    private var tint: Color { state == .failed ? MeeshyColors.error : accent }

    var body: some View {
        MeeshyProgressRing(progress: state == .failed ? 1 : fraction, label: nil, diameter: diameter,
                           tint: .solid(tint), showsPercent: false)
        .overlay(alignment: .bottom) { percentCapsule.offset(y: MeeshySpacing.sm) }
        .allowsHitTesting(false)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(PieceTransferCopy.accessibilityLabel(state, cancellable: isCancellable))
        .accessibilityValue(PieceTransferCopy.accessibilityValue(state))
        .accessibilityAddTraits(.updatesFrequently)
        .accessibilityActions {
            if isCancellable {
                Button(PieceTransferCopy.accessibilityLabel(state, cancellable: true), action: onCancel)
            }
        }
    }

    @ViewBuilder
    private var percentCapsule: some View {
        if let bytes = state.bytes, bytes.done > 0 {
            Text(verbatim: bytes.fraction.formatted(.percent.precision(.fractionLength(0))))
                .font(MeeshyFont.relative(9, weight: .bold, design: .monospaced))
                .foregroundStyle(Color.white)
                .padding(.horizontal, MeeshySpacing.xs)
                .padding(.vertical, 1)
                .background(Capsule().fill(MeeshyColors.mediaScrim))
                .fixedSize()
        }
    }
}
