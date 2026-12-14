import SwiftUI
import MeeshySDK

/// Ce qu'une `StickerRefArtwork` peint, carré. Interne : `StickerRefView` est la seule porte.
struct StickerArtworkView: View {
    let artwork: StickerRefArtwork
    let labels: StickerRefLabels
    /// En attente de la première lecture : le texte alternatif tient la place, sans « indisponible ».
    let isPending: Bool

    var body: some View {
        content
            .aspectRatio(1, contentMode: .fit)
    }

    @ViewBuilder
    private var content: some View {
        switch artwork {
        case .pack(let pack):
            StickerPackArtworkView(pack: pack)
        case .image(let data):
            StickerImageArtwork(data: data)
        case .glyph(let glyph):
            StickerGlyphView(glyph: glyph)
        case .provider(let media):
            ProviderMediaView(media: media, phase: .pending, labels: labels)
        case .providerMedia(let media, let data):
            ProviderMediaView(media: media, phase: .loaded(data), labels: labels)
        case .providerMissing(let media):
            ProviderMediaView(media: media, phase: .missing, labels: labels)
        case .unavailable(let fallback):
            StickerFallbackView(fallback: fallback, labels: labels, isPending: isPending)
        }
    }
}

/// Un item de pack : son actif, ses jauges (#23532) puis les textes de ses zones par-dessus, dans le carré de
/// référence (512).
struct StickerPackArtworkView: View {
    let pack: StickerPackArtwork

    var body: some View {
        ZStack {
            switch pack.format {
            case .lottie: StickerLottieArtwork(data: pack.data, sha256: pack.sha256)
            case .webp: StickerImageArtwork(data: pack.data)
            }
            if !pack.gauges.isEmpty { StickerGaugeOverlay(gauges: pack.gauges) }
            if !pack.texts.isEmpty { StickerZoneTextOverlay(texts: pack.texts) }
        }
    }
}

/// Un `.lottie` joué par le moteur partagé. lottie-ios lit un FICHIER : les octets vérifiés du magasin se
/// posent sous leur empreinte (immuable) dans un dossier de cache, une fois, hors du fil principal.
struct StickerLottieArtwork: View {
    let data: Data
    let sha256: String
    @State private var film: LottieFilmSource?

    var body: some View {
        ZStack {
            if let film { LottieLayerView(film: film, contentMode: .fit) }
        }
        .task(id: sha256) {
            guard let url = await StickerFilmFile.url(for: data, sha256: sha256),
                  let loaded = await LottieFilm.load(url: url), !Task.isCancelled else { return }
            film = loaded
        }
    }
}

/// Le fichier `.lottie` d'un actif vérifié, nommé par son empreinte.
nonisolated enum StickerFilmFile {
    static var directory: URL {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("meeshy-sticker-ref-films", isDirectory: true)
    }

    @concurrent
    static func url(for data: Data, sha256: String) async -> URL? {
        guard sha256.count == 64, sha256.allSatisfy(\.isHexDigit) else { return nil }
        let file = directory.appendingPathComponent("\(sha256.lowercased()).lottie")
        let size = (try? FileManager.default.attributesOfItem(atPath: file.path)[.size] as? Int) ?? nil
        if size == data.count { return file }
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try data.write(to: file, options: .atomic)
            return file
        } catch {
            return nil
        }
    }
}

/// Une image (WebP de pack, sticker de bibliothèque) : animée si elle l'est, sa première image sinon.
struct StickerImageArtwork: View {
    let data: Data
    @State private var presentation: StickerImagePresentation?

    var body: some View {
        ZStack {
            switch presentation {
            case .animated(let decoded)?: AnimatedImageView(decoded: decoded)
            case .still(let image)?: Image(uiImage: image).resizable().scaledToFit()
            case nil: EmptyView()
            }
        }
        .task(id: data) {
            presentation = await StickerImagePresentation.decode(data)
        }
    }
}

/// **Le choix de rendu d'une image de sticker (#23147)** : un WebP (ou un GIF) ANIMÉ se joue par
/// `AnimatedImageDecoder`, que l'ImageIO d'iOS 16 lit ; une image fixe, ou une animation que le décodeur ne
/// rend pas, se montre par sa PREMIÈRE image. Un octet qui ne se lit pas ne montre rien, et la vue garde la
/// place. Le décodage rend une valeur NEUVE (`sending`) : elle passe du fil de décodage à la vue sans être
/// partagée.
nonisolated enum StickerImagePresentation {
    case animated(AnimatedImageDecoder.Decoded)
    case still(UIImage)

    /// Un sticker fait au plus 512 px de côté (`StickerPackRevisionLimits.canvas`).
    static let maxPixelSize = StickerPackRevisionLimits.canvas

    @concurrent
    static func decode(_ data: Data) async -> sending StickerImagePresentation? {
        if let decoded = AnimatedImageDecoder.decode(data, maxPixelSize: maxPixelSize) { return .animated(decoded) }
        return UIImage(data: data).map(StickerImagePresentation.still)
    }
}

/// Les textes des zones, posés comme le web et Android les posent : la boîte de la zone dans le carré de
/// 512, la taille et les lignes de la mise en page partagée, le sens du texte entier.
struct StickerZoneTextOverlay: View {
    let texts: [StickerZoneText]

    var body: some View {
        GeometryReader { geometry in
            let scale = min(geometry.size.width, geometry.size.height) / CGFloat(StickerPackRevisionLimits.canvas)
            ForEach(Array(texts.enumerated()), id: \.offset) { _, zoneText in
                StickerZoneTextView(zoneText: zoneText, scale: scale)
            }
        }
        .allowsHitTesting(false)
    }
}

/// Une zone écrite dans SA police quand elle en déclare une (#23530) : la police système tient la place le
/// temps de la lire, puis la zone s'écrit dans le fichier servi. La taille et les lignes ne changent pas :
/// la mise en page partagée a déjà compté avec les chasses de cette police.
struct StickerZoneTextView: View {
    let zoneText: StickerZoneText
    let scale: CGFloat
    @State private var loaded: StickerCatalogueInstantFace?

    var body: some View {
        let box = zoneText.zone.box
        Text(zoneText.layout.lines.joined(separator: "\n"))
            .font(font(size: CGFloat(zoneText.layout.fontSize) * scale))
            .foregroundStyle(StickerZoneStyle.color(zoneText.zone.color))
            .multilineTextAlignment(StickerZoneStyle.alignment(zoneText.zone.align))
            .lineLimit(zoneText.layout.lines.count)
            .fixedSize(horizontal: false, vertical: true)
            .frame(width: CGFloat(box.width) * scale, height: CGFloat(box.height) * scale,
                   alignment: StickerZoneStyle.frameAlignment(zoneText.zone.align))
            .environment(\.layoutDirection, zoneText.layout.direction == .rtl ? .rightToLeft : .leftToRight)
            .rotationEffect(.degrees(zoneText.zone.rotation ?? 0))
            .position(x: (CGFloat(box.x) + CGFloat(box.width) / 2) * scale,
                      y: (CGFloat(box.y) + CGFloat(box.height) / 2) * scale)
            .task(id: zoneText.zone.font) {
                guard StickerZoneFaces.shared.face(zoneText.zone.font) == nil else { return }
                loaded = await StickerZoneFaces.shared.load(zoneText.zone.font)
            }
    }

    private func font(size: CGFloat) -> Font {
        StickerZoneStyle.font(face: loaded ?? StickerZoneFaces.shared.face(zoneText.zone.font),
                              size: size, weight: zoneText.zone.weight)
    }
}

/// Le style d'une zone : poids, couleur (`#RRGGBB` du manifeste) et alignement dans le sens du texte.
enum StickerZoneStyle {
    /// La police d'un texte DESSINÉ dans le sticker : sa taille vient de la mise en page partagée, à l'échelle
    /// du carré, comme le reste du dessin. Dynamic Type ne s'y applique pas — le texte grandirait hors de sa
    /// zone et le sticker ne serait plus celui que l'expéditeur a vu ; VoiceOver le lit en entier, et le texte
    /// du message (`content`) suit, lui, la taille de l'utilisateur.
    static func drawnFont(size: CGFloat, weight: Font.Weight) -> Font {
        Font.system(size: size, weight: weight)
    }

    /// La police de la zone quand elle est chargée, à sa propre graisse ; la police système à la graisse de la
    /// zone sinon.
    static func font(face: StickerCatalogueInstantFace?, size: CGFloat, weight: StickerTextWeight) -> Font {
        face.map { Font($0.font(size: size)) } ?? drawnFont(size: size, weight: self.weight(weight))
    }

    static func weight(_ weight: StickerTextWeight) -> Font.Weight {
        switch weight {
        case .regular: .regular
        case .bold: .bold
        case .black: .black
        }
    }

    /// La couleur d'une zone, lue composante par composante ; une couleur illisible vaut le noir du dessin.
    static func color(_ hex: String) -> Color {
        let digits = hex.hasPrefix("#") ? String(hex.dropFirst()) : hex
        guard digits.count == 6, let value = UInt32(digits, radix: 16) else { return .black }
        return Color(.sRGB, red: Double((value >> 16) & 0xFF) / 255, green: Double((value >> 8) & 0xFF) / 255,
                     blue: Double(value & 0xFF) / 255, opacity: 1)
    }

    /// `start` et `end` suivent le sens du texte : la vue pose `layoutDirection` depuis la mise en page, donc
    /// `leading` est à DROITE pour une ligne arabe.
    static func alignment(_ align: StickerTextAlign) -> TextAlignment {
        switch align {
        case .center: .center
        case .start: .leading
        case .end: .trailing
        }
    }

    static func frameAlignment(_ align: StickerTextAlign) -> Alignment {
        switch align {
        case .center: .center
        case .start: .leading
        case .end: .trailing
        }
    }
}

/// Un emoji, dessiné par le système à la taille du carré.
struct StickerGlyphView: View {
    let glyph: String

    var body: some View {
        GeometryReader { geometry in
            Text(glyph)
                .font(StickerZoneStyle.drawnFont(size: min(geometry.size.width, geometry.size.height) * 0.8, weight: .regular))
                .frame(width: geometry.size.width, height: geometry.size.height)
        }
    }
}

/// Le repli : ce que le sticker REPRÉSENTE (son texte alternatif, souvent un emoji), son titre, et
/// « Sticker indisponible » une fois la lecture finie.
struct StickerFallbackView: View {
    let fallback: StickerRefFallback
    let labels: StickerRefLabels
    let isPending: Bool

    var body: some View {
        VStack(spacing: 4) {
            if let alt = fallback.alt, !alt.isEmpty {
                Text(alt)
                    .font(.title)
                    .multilineTextAlignment(.center)
                    .lineLimit(2)
                    .minimumScaleFactor(0.5)
            }
            if let title = fallback.title, !title.isEmpty {
                Text(title).font(.footnote.weight(.semibold)).lineLimit(2)
            }
            if !isPending {
                Text(labels.unavailable).font(.caption2).foregroundStyle(.secondary).lineLimit(2)
            }
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .padding(8)
    }
}
