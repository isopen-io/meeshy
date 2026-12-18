import SwiftUI
import MeeshySDK

// MARK: - Un Instant du catalogue écrit sa donnée dans son style (#23591)

/// **Le texte d'un Instant du catalogue**, posé sur son film SANS donnée.
///
/// Chaque ligne qui porte un emplacement s'écrit à la place que le relevé a
/// mesurée, dans la police, la graisse, l'interlettrage, la peinture et la
/// transformation du dessin. Une valeur plus longue rétrécit, puis se coupe.
/// Parti EN DIRECT (`live`), chaque emplacement de l'horloge — l'heure, la
/// date, la saison (#23810) — avance tant que le sticker est à l'écran, au
/// fuseau de l'expéditeur. Sur un cadran
/// (#23606), ce sont les aiguilles qui tournent jusqu'à l'heure de l'emplacement ;
/// sur un afficheur (#23630), ses segments qui s'allument ; sur une jauge (#23532),
/// sa pièce graduée qui se pose à la valeur écrite, sous le texte.
public struct StickerCatalogueInstantText: View {

    let instant: StickerCatalogueInstant
    let faces: [String: StickerCatalogueInstantFace]
    let slots: [String: String]
    let box: CGFloat
    let side: CGFloat
    let live: StickerLive?

    public init(instant: StickerCatalogueInstant, faces: [String: StickerCatalogueInstantFace],
                slots: [String: String], box: CGFloat, side: CGFloat, live: StickerLive? = nil) {
        self.instant = instant
        self.faces = faces
        self.slots = slots
        self.box = box
        self.side = side
        self.live = live.flatMap { $0.datum == instant.livable ? $0 : nil }
    }

    public var body: some View {
        if let live {
            TimelineView(.periodic(from: StickerVivantTick.minuteStart(of: Date()), by: 60)) { context in
                canvas(instant.shownSlots(slots, liveTexts: liveTexts(at: context.date, live: live)))
            }
        } else {
            canvas(slots)
        }
    }

    /// L'horloge qui court. L'heure s'écrit dans le cycle du lecteur, et sur 24 heures quand des aiguilles ou des
    /// segments la posent.
    private func liveTexts(at date: Date, live: StickerLive) -> [StickerInstantData: String] {
        StickerVivantTick.texts(instant.refreshed, at: date, timeZoneID: live.timeZoneID,
                                dial: instant.clock != nil || instant.display != nil)
    }

    private func canvas(_ shown: [String: String]) -> some View {
        let written = StickerCatalogueInstantInk.lines(of: instant, faces: faces, slots: shown)
        let clock = StickerCatalogueInstantHands.of(instant, slots: shown)
        let segments = StickerCatalogueInstantSegments.of(instant, slots: shown)
        let gauge = instant.gaugePose(shown)
        return Canvas { context, _ in
            let k = side / max(box, 1)
            context.scaleBy(x: k, y: k)
            if let gauge { StickerGaugePainter.paint(gauge, in: context) }
            for line in written {
                var local = context
                local.concatenate(line.transform)
                line.layers.forEach { Self.paint(line.path, $0, in: local) }
            }
            if let clock {
                for hand in clock.hands { hand.layers.forEach { Self.paint(hand.path, $0, in: context) } }
                if let cap = clock.cap, let fill = Self.ink(cap.fill) { context.fill(cap.path, with: .color(fill)) }
            }
            if let segments {
                for path in segments.paths { segments.layers.forEach { Self.paint(path, $0, in: context) } }
            }
        }
        .frame(width: side, height: side)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    /// Le halo d'abord, aux joints ronds, puis l'encre : `paint-order="stroke"`.
    private static func paint(_ path: Path, _ layer: StickerCatalogueInstantLayer, in context: GraphicsContext) {
        var painted = context
        painted.opacity = layer.opacity
        if let stroke = layer.stroke.flatMap(ink), layer.strokeWidth > 0 {
            painted.stroke(path, with: .color(stroke),
                           style: StrokeStyle(lineWidth: layer.strokeWidth, lineCap: .round, lineJoin: .round))
        }
        if let fill = layer.fill.flatMap(ink) {
            painted.fill(path, with: .color(fill))
        }
    }

    /// La couleur relevée dans le dessin, pas une couleur de l'interface ; une couleur illisible ne se peint pas.
    private static func ink(_ hex: String) -> Color? {
        HexColor(hex: hex).map { Color(red: $0.r, green: $0.g, blue: $0.b, opacity: $0.a) }
    }
}

/// **Les lignes composées d'un Instant**, prêtes à peindre — une fonction des
/// valeurs reçues : rien ne se compose dans la boucle de dessin.
struct StickerCatalogueInstantInk {
    let path: Path
    let transform: CGAffineTransform
    let layers: [StickerCatalogueInstantLayer]

    static func lines(of instant: StickerCatalogueInstant, faces: [String: StickerCatalogueInstantFace],
                      slots: [String: String]) -> [StickerCatalogueInstantInk] {
        instant.lines.compactMap { line -> StickerCatalogueInstantInk? in
            guard line.slot != nil, let face = faces[line.font],
                  let outline = StickerCatalogueInstantTypesetter.path(line.shown(in: slots), line: line, face: face) else { return nil }
            return StickerCatalogueInstantInk(path: Path(outline), transform: line.transform, layers: line.layers)
        }
    }
}

extension StickerCatalogueInstant {
    /// Ce que VoiceOver dit d'un Instant : les valeurs qu'il écrit, dans l'ordre.
    public func spokenValues(_ slots: [String: String]) -> String {
        self.slots.map { slot -> String in
            let value = slots[slot.slot]?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return value.isEmpty ? slot.text : value
        }
        .joined(separator: ", ")
    }
}
