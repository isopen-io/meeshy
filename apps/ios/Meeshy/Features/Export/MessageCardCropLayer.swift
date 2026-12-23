import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

/// **RECADRER UNE PHOTO DE LA CARTE** (#18805) — ce que le mode « Recadrer »
/// offre, décidé sans vue : quelles photos se recadrent, et ce que chaque
/// action du lecteur d'écran fait du cadrage.
///
/// Pincer une zone de l'aperçu règle l'ÉCHELLE de sa partie ; le cadrage est la
/// facette « Cadrage », pour que les deux gestes ne se volent jamais l'un l'autre.
enum MessageCardCropRule {

    /// Le côté de la photo qu'une action du lecteur d'écran fait apparaître.
    enum Side: CaseIterable {
        case top, bottom, left, right
    }

    /// Ce qu'une action du lecteur d'écran déplace : un cinquième du cadre.
    static let revealStep = 0.2
    /// Ce qu'une action du lecteur d'écran zoome ou dézoome.
    static let zoomStep = 1.25

    /// « Recadrer » s'offre dès que la carte a une photo, une vidéo ou un fond
    /// recadrable dont les pixels sont là — sans avoir à toucher la photo
    /// d'abord (#18810), quelle que soit l'entrée qui a ouvert l'atelier.
    static func offers(framed: [MessageCardFramedMedia], pictured: Set<String>) -> Bool {
        !usable(framed, pictured: pictured).isEmpty
    }

    /// Les photos qu'on recadre, une fois le mode ouvert : toutes celles de la carte dont les pixels sont là.
    static func usable(_ framed: [MessageCardFramedMedia], pictured: Set<String>) -> [MessageCardFramedMedia] {
        framed.filter { pictured.contains($0.mediaID) }
    }

    /// Faire apparaître un côté de la photo : elle glisse vers le côté opposé.
    static func revealed(_ side: Side, from framing: MessageCardFraming, media: MessageCardFramedMedia,
                         pixelWidth: Double, pixelHeight: Double) -> MessageCardFraming.Move {
        let dx = media.frame.width * revealStep
        let dy = media.frame.height * revealStep
        let shift: (x: Double, y: Double)
        switch side {
        case .top: shift = (0, dy)
        case .bottom: shift = (0, -dy)
        case .left: shift = (dx, 0)
        case .right: shift = (-dx, 0)
        }
        return framing.panned(dx: shift.x, dy: shift.y, pixelWidth: pixelWidth, pixelHeight: pixelHeight, in: media.frame)
    }

    /// La partie sous le doigt pendant un cadrage : la plus petite zone touchée,
    /// hors des médias et du fond, qui se cadrent.
    static func part(under point: CGPoint, scale: CGFloat, regions: [MessageCardRegion]) -> MessageCardPartID? {
        guard scale > 0 else { return nil }
        let x = Double(point.x / scale), y = Double(point.y / scale)
        return regions
            .filter { $0.part != .media && $0.part != .background }
            .filter { x >= $0.x && x <= $0.x + $0.width && y >= $0.y && y <= $0.y + $0.height }
            .min { $0.width * $0.height < $1.width * $1.height }?.part
    }

    /// Ce qui distingue les cadrages dans une clé de peinture : changer de cadrage repeint la carte.
    static func key(_ framings: [String: MessageCardFraming]) -> String {
        framings.filter { !$0.value.isCentered }.sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value.key)" }.joined(separator: ",")
    }
}

/// Une photo recadrable et ses pixels.
struct MessageCardCropTarget {
    let media: MessageCardFramedMedia
    let picture: CGImage
}

/// Le cadrage en cours sous les doigts.
private struct MessageCardLiveFraming: Equatable {
    let mediaID: String
    let base: MessageCardFraming
    var framing: MessageCardFraming
    var edged: Bool
}

/// **La couche de recadrage** posée sur l'aperçu : chaque photo recadrable se
/// glisse (la photo suit le doigt dans son cadre), se pince (zoom et dézoom),
/// se recentre par un double toucher. Pendant le geste, la photo se peint ici,
/// sous le doigt, sans attendre la carte ; elle reste peinte jusqu'à ce que la
/// carte repeinte soit là. Un simple toucher dit OÙ il tombe : l'hôte décide.
struct MessageCardCropLayer: View {
    let targets: [MessageCardCropTarget]
    let framings: [String: MessageCardFraming]
    let scale: CGFloat
    /// La carte affichée porte déjà les derniers cadrages.
    let settled: Bool
    /// Le visuel que règle aussi le curseur : sa photo vive se montre jusqu'à la carte repeinte.
    let selectedID: String?
    let commit: (String, MessageCardFraming) -> Void
    /// Un toucher, en points de l'aperçu, et le visuel qu'il touche.
    let onTap: (CGPoint, MessageCardFramedMedia?) -> Void

    @State private var live: MessageCardLiveFraming?

    private static let space = "imager.card"

    var body: some View {
        ZStack(alignment: .topLeading) {
            Color.white.opacity(0.001)
                .contentShape(Rectangle())
                .gesture(tap(on: nil))
                .accessibilityHidden(true)
            ForEach(targets, id: \.media.mediaID) { target in
                zone(target)
            }
        }
        .coordinateSpace(name: Self.space)
    }

    private func tap(on target: MessageCardFramedMedia?) -> some Gesture {
        SpatialTapGesture(count: 1, coordinateSpace: .named(Self.space)).onEnded { onTap($0.location, target) }
    }

    private static func shape(of media: MessageCardFramedMedia, scale: CGFloat) -> UnevenRoundedRectangle {
        let radius = CGFloat(media.radius) * scale
        func corner(_ corner: MessageCardCorners) -> CGFloat { media.corners.contains(corner) ? radius : 0 }
        return UnevenRoundedRectangle(topLeadingRadius: corner(.topLeft), bottomLeadingRadius: corner(.bottomLeft),
                                      bottomTrailingRadius: corner(.bottomRight), topTrailingRadius: corner(.topRight),
                                      style: .continuous)
    }

    private func framing(of id: String) -> MessageCardFraming {
        if let live, live.mediaID == id { return live.framing }
        return framings[id] ?? .centered
    }

    private func zone(_ target: MessageCardCropTarget) -> some View {
        let media = target.media
        let id = media.mediaID
        let width = CGFloat(media.frame.width) * scale
        let height = CGFloat(media.frame.height) * scale
        let shape = Self.shape(of: media, scale: scale)
        let showsLive = live?.mediaID == id || (!settled && selectedID == id)
        return ZStack(alignment: .topLeading) {
            if showsLive {
                livePicture(target, framing: framing(of: id))
            }
            shape
                .strokeBorder(Color.white.opacity(0.9), style: StrokeStyle(lineWidth: MeeshyBorder.strong, dash: [6, 4]))
        }
        .frame(width: max(width, 1), height: max(height, 1), alignment: .topLeading)
        .clipShape(shape)
        .contentShape(Rectangle())
        .gesture(cropGesture(target))
        .onTapGesture(count: 2) { recenter(target) }
        .simultaneousGesture(tap(on: media))
        .rotationEffect(.radians(media.rotation), anchor: Self.pivot(of: media))
        .offset(x: CGFloat(media.frame.x) * scale, y: CGFloat(media.frame.y) * scale)
        .modifier(MessageCardCropAccessibility(
            isBackdrop: media.isBackdrop,
            zoom: framing(of: id).zoom,
            act: { act($0, on: target) }
        ))
    }

    /// Le pivot de l'inclinaison d'une carte (#18810), relatif au cadre de la photo :
    /// la zone tourne avec la photo peinte, autour du même point.
    static func pivot(of media: MessageCardFramedMedia) -> UnitPoint {
        guard media.rotation != 0, media.frame.width > 0, media.frame.height > 0 else { return .center }
        return UnitPoint(x: (media.pivotX - media.frame.x) / media.frame.width,
                         y: (media.pivotY - media.frame.y) / media.frame.height)
    }

    /// La photo telle que le cadrage la pose, en points de l'aperçu, relative au coin du cadre.
    private func livePicture(_ target: MessageCardCropTarget, framing: MessageCardFraming) -> some View {
        let frame = target.media.frame
        let drawn = framing.drawn(pixelWidth: Double(target.picture.width), pixelHeight: Double(target.picture.height), in: frame)
        return Image(decorative: target.picture, scale: 1)
            .resizable()
            .frame(width: CGFloat(drawn.width) * scale, height: CGFloat(drawn.height) * scale)
            .offset(x: CGFloat(drawn.x - frame.x) * scale, y: CGFloat(drawn.y - frame.y) * scale)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

    // MARK: - Gestes

    private func cropGesture(_ target: MessageCardCropTarget) -> some Gesture {
        DragGesture(minimumDistance: 1)
            .simultaneously(with: MagnificationGesture())
            .onChanged { value in
                follow(target, translation: value.first?.translation ?? .zero, magnification: value.second ?? 1)
            }
            .onEnded { _ in conclude() }
    }

    /// Le doigt pilote le cadrage, image par image : d'abord le zoom autour du
    /// milieu du cadre, puis le glissement — une butée se fait sentir une fois.
    private func follow(_ target: MessageCardCropTarget, translation: CGSize, magnification: CGFloat) {
        let id = target.media.mediaID
        let base = live?.mediaID == id ? live?.base ?? framing(of: id) : framing(of: id)
        let pixels = (width: Double(target.picture.width), height: Double(target.picture.height))
        let zoomed = base.zoomed(by: Double(magnification), pixelWidth: pixels.width, pixelHeight: pixels.height, in: target.media.frame)
        let panned = zoomed.framing.panned(dx: Double(translation.width / max(scale, 0.0001)),
                                          dy: Double(translation.height / max(scale, 0.0001)),
                                          pixelWidth: pixels.width, pixelHeight: pixels.height, in: target.media.frame)
        let edged = zoomed.hitEdge || panned.hitEdge
        if edged && live?.edged != true { HapticFeedback.soft() }
        live = MessageCardLiveFraming(mediaID: id, base: base, framing: panned.framing, edged: edged)
    }

    private func conclude() {
        guard let live else { return }
        commit(live.mediaID, live.framing)
        self.live = nil
    }

    private func recenter(_ target: MessageCardCropTarget) {
        commit(target.media.mediaID, .centered)
    }

    /// Une action du lecteur d'écran, appliquée au cadrage enregistré.
    private func act(_ action: MessageCardCropAction, on target: MessageCardCropTarget) {
        let id = target.media.mediaID
        let current = framings[id] ?? .centered
        let pixels = (width: Double(target.picture.width), height: Double(target.picture.height))
        let move: MessageCardFraming.Move
        switch action {
        case .zoomIn:
            move = current.zoomed(by: MessageCardCropRule.zoomStep, pixelWidth: pixels.width, pixelHeight: pixels.height, in: target.media.frame)
        case .zoomOut:
            move = current.zoomed(by: 1 / MessageCardCropRule.zoomStep, pixelWidth: pixels.width, pixelHeight: pixels.height, in: target.media.frame)
        case .recenter:
            move = MessageCardFraming.Move(framing: .centered, hitEdge: false)
        case let .reveal(side):
            move = MessageCardCropRule.revealed(side, from: current, media: target.media, pixelWidth: pixels.width, pixelHeight: pixels.height)
        }
        if move.hitEdge { HapticFeedback.soft() }
        commit(id, move.framing)
    }
}

/// Ce que le lecteur d'écran peut faire d'une photo qu'on cadre.
enum MessageCardCropAction {
    case zoomIn, zoomOut, recenter
    case reveal(MessageCardCropRule.Side)
}

/// Chaque photo recadrable est UN élément pour le lecteur d'écran : son nom,
/// son zoom, et les actions Zoomer, Dézoomer, Recentrer, Montrer le haut / le
/// bas / la gauche / la droite.
private struct MessageCardCropAccessibility: ViewModifier {
    let isBackdrop: Bool
    let zoom: Double
    let act: (MessageCardCropAction) -> Void

    func body(content: Content) -> some View {
        content
            .accessibilityElement()
            .accessibilityLabel(isBackdrop
                ? MessageCardExportText.text("export.card.crop.backdrop", "Fond à recadrer")
                : MessageCardExportText.text("export.card.crop.photo", "Photo à recadrer"))
            .accessibilityValue(Text(zoom, format: .percent.precision(.fractionLength(0))))
            .accessibilityAction(named: Text(MessageCardExportText.text("export.card.crop.zoomIn", "Zoomer"))) { act(.zoomIn) }
            .accessibilityAction(named: Text(MessageCardExportText.text("export.card.crop.zoomOut", "Dézoomer"))) { act(.zoomOut) }
            .accessibilityAction(named: Text(MessageCardExportText.text("export.card.crop.recenter", "Recentrer"))) { act(.recenter) }
            .accessibilityAction(named: Text(MessageCardExportText.text("export.card.crop.showTop", "Montrer le haut"))) { act(.reveal(.top)) }
            .accessibilityAction(named: Text(MessageCardExportText.text("export.card.crop.showBottom", "Montrer le bas"))) { act(.reveal(.bottom)) }
            .accessibilityAction(named: Text(MessageCardExportText.text("export.card.crop.showLeft", "Montrer la gauche"))) { act(.reveal(.left)) }
            .accessibilityAction(named: Text(MessageCardExportText.text("export.card.crop.showRight", "Montrer la droite"))) { act(.reveal(.right)) }
    }
}

// MARK: - La feuille : la facette « Cadrage »

extension MessageCardExportSheet {

    /// Les photos recadrables de la carte affichée, avec leurs pixels.
    func cropTargets(_ rendered: Rendered) -> [MessageCardCropTarget] {
        let pictures = paintedPictures.images
        return MessageCardCropRule.usable(rendered.framedMedia, pictured: Set(pictures.keys)).compactMap { media in
            pictures[media.mediaID].map { MessageCardCropTarget(media: media, picture: $0) }
        }
    }

    /// Ce que l'aperçu cadre : rien hors de la facette « Cadrage ».
    var framingTargets: [MessageCardCropTarget] {
        guard facet == .framing, let rendered else { return [] }
        return cropTargets(rendered)
    }

    /// Le visuel que règle le curseur : le dernier touché, sinon le premier.
    func framedTarget(among targets: [MessageCardCropTarget]) -> MessageCardCropTarget? {
        targets.first { $0.media.mediaID == framedID } ?? targets.first
    }

    func cropLayer(_ targets: [MessageCardCropTarget], rendered: Rendered, scale: CGFloat) -> MessageCardCropLayer {
        MessageCardCropLayer(
            targets: targets,
            framings: framings,
            scale: scale,
            settled: ready,
            selectedID: framedTarget(among: targets)?.media.mediaID,
            commit: applyFraming,
            onTap: { point, target in tapWhileFraming(point, target: target, rendered: rendered, scale: scale) }
        )
    }

    func applyFraming(_ id: String, _ framing: MessageCardFraming) {
        framedID = id
        framings[id] = framing.isCentered ? nil : framing
    }

    /// Cadrer n'enferme pas : toucher un autre visuel le désigne, toucher une
    /// autre partie de la carte ouvre sa facette.
    private func tapWhileFraming(_ point: CGPoint, target: MessageCardFramedMedia?, rendered: Rendered, scale: CGFloat) {
        let part = target.map(\.isBackdrop) == false ? nil : MessageCardCropRule.part(under: point, scale: scale, regions: rendered.regions + rendered.nameRegions)
        if let part {
            pick(part)
        } else if let target {
            framedID = target.mediaID
        } else {
            pick(.background)
        }
    }

    var framingRow: ImagerFramingRow {
        ImagerFramingRow(targets: framingTargets, selectedID: framedTarget(among: framingTargets)?.media.mediaID,
                         framings: framings, onSelect: { framedID = $0 }, onFrame: applyFraming)
    }
}

/// **LES RÉGLAGES DU CADRAGE** (#25966) — quel visuel, son zoom, et le retour
/// au centre. Le curseur dit au lecteur d'écran ce que le pincement fait au doigt.
struct ImagerFramingRow: View {
    let targets: [MessageCardCropTarget]
    let selectedID: String?
    let framings: [String: MessageCardFraming]
    let onSelect: (String) -> Void
    let onFrame: (String, MessageCardFraming) -> Void

    private static let thumb = MeeshyControlSize.tapTarget
    private static let shownThumbs: CGFloat = 2.5

    var body: some View {
        if let target = targets.first(where: { $0.media.mediaID == selectedID }) ?? targets.first {
            let framing = framings[target.media.mediaID] ?? .centered
            HStack(spacing: MeeshySpacing.smPlus) {
                if targets.count > 1 {
                    thumbs(selected: target.media.mediaID)
                }
                MeeshyLabeledSlider(
                    ImagerWords.zoom,
                    value: Binding(get: { framing.zoom }, set: { zoom(target, from: framing, to: $0) }),
                    in: MessageCardFraming.zoomRange,
                    step: 0.1,
                    valueText: ImagerWords.zoomValue(framing.zoom)
                )
                Button {
                    onFrame(target.media.mediaID, .centered)
                } label: {
                    Image(systemName: "dot.viewfinder")
                        .font(.title3)
                        .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
                        .contentShape(Rectangle())
                }
                .buttonStyle(MessageCardPressStyle())
                .foregroundStyle(.primary)
                .disabled(framing.isCentered)
                .opacity(framing.isCentered ? MeeshyOpacity.medium : 1)
                .accessibilityLabel(ImagerWords.recenter)
                .accessibilityIdentifier("imager.framing.recenter")
            }
            .padding(.horizontal, MeeshySpacing.lg)
            .meeshyGlassTone(.theme)
        }
    }

    private func zoom(_ target: MessageCardCropTarget, from framing: MessageCardFraming, to zoom: Double) {
        guard abs(zoom - framing.zoom) > 0.001 else { return }
        onFrame(target.media.mediaID, framing.zoomed(
            by: zoom / framing.zoom, pixelWidth: Double(target.picture.width), pixelHeight: Double(target.picture.height),
            in: target.media.frame
        ).framing)
    }

    private func thumbs(selected: String) -> some View {
        MeeshyFadingScrollView {
            HStack(spacing: MeeshySpacing.xs) {
                ForEach(Array(targets.enumerated()), id: \.element.media.mediaID) { index, target in
                    let isSelected = target.media.mediaID == selected
                    Button {
                        onSelect(target.media.mediaID)
                    } label: {
                        MessageCardFeaturedThumb(picture: target.picture, kind: target.media.kind)
                            .overlay(
                                RoundedRectangle(cornerRadius: MeeshyRadius.smPlus, style: .continuous)
                                    .strokeBorder(isSelected ? Color.primary : Color.clear, lineWidth: MeeshyBorder.strong)
                            )
                    }
                    .buttonStyle(MessageCardPressStyle())
                    .accessibilityLabel(MessageCardExportText.featuredLabel(target.media.kind, position: index + 1, count: targets.count))
                    .accessibilityAddTraits(isSelected ? [.isSelected] : [])
                }
            }
        }
        .frame(width: Self.thumb * min(CGFloat(targets.count), Self.shownThumbs) + MeeshySpacing.xs)
    }
}
