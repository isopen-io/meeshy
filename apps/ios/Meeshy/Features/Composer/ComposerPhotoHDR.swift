import CoreGraphics
import CoreImage
import Foundation
import ImageIO
import MeeshySDK
import MeeshyUI
import os
import UniformTypeIdentifiers

/// **La règle du HDR d'une photo peinte** (OPUS-17, audit 09 § F2) — pure, sans GPU.
///
/// Le miroir du noyau `meeshyPhotoHeadroom` : le gain d'un pixel est le rapport de
/// luminance (linéaire) entre la prise lue en HDR et sa base SDR, jamais sous 1
/// (le look ne s'assombrit pas), borné à `maxGain` ; une base noire ne gagne rien.
nonisolated enum ComposerPhotoHDRRule {
    static let maxGain: Float = 16
    static let blackFloor: Float = 0.0001

    static func gain(sdrLuminance ys: Float, hdrLuminance yh: Float) -> Float {
        guard ys > blackFloor else { return 1 }
        return min(max(yh / ys, 1), maxGain)
    }

    /// Les octets portent-ils une carte de gain (Apple ou ISO 21496-1) ?
    static func carriesGainMap(_ data: Data) -> Bool {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return false }
        return gainMapTypes.contains { CGImageSourceCopyAuxiliaryDataInfoAtIndex(source, 0, $0) != nil }
    }

    private static var gainMapTypes: [CFString] {
        guard #available(iOS 18.0, *) else { return [kCGImageAuxiliaryDataTypeHDRGainMap] }
        return [kCGImageAuxiliaryDataTypeHDRGainMap, kCGImageAuxiliaryDataTypeISOGainMap]
    }
}

/// Le noyau Metal, chargé une fois depuis la bibliothèque de l'app ; `nil` si elle
/// manque : la photo peinte reste alors SDR, comme avant OPUS-17.
nonisolated enum ComposerPhotoHeadroomKernel {
    static let functionName = "meeshyPhotoHeadroom"

    static let shared: CIColorKernel? = {
        guard let url = Bundle(for: ComposerPhotoHeadroomBundleToken.self).url(forResource: "default", withExtension: "metallib"),
              let data = try? Data(contentsOf: url) else { return nil }
        return try? CIColorKernel(functionName: functionName, fromMetalLibraryData: data)
    }()
}

nonisolated private final class ComposerPhotoHeadroomBundleToken {}

/// **La lumière de la prise, rendue à la photo peinte** (OPUS-17).
///
/// La prise est lue deux fois, debout, à sa pleine définition : avec sa carte de
/// gain (`expandToHDR`) et sans. Le peintre unique pose `lifted` juste après
/// l'effet du visage, avant le cadre et le texte (`ComposerLookPainter.paint`) :
/// seule la photo regagne sa lumière, le cadre et le texte restent au blanc de
/// référence. `nil` avant iOS 18, sans carte de gain, sans noyau, ou quand les
/// octets n'ont pas la taille de l'image peinte.
nonisolated struct ComposerPhotoHeadroom {
    let hdr: CIImage
    let sdr: CIImage
    private let kernel: CIColorKernel

    init(hdr: CIImage, sdr: CIImage, kernel: CIColorKernel) {
        self.hdr = hdr
        self.sdr = sdr
        self.kernel = kernel
    }

    static func read(_ data: Data?, size: CGSize,
                     kernel: CIColorKernel? = ComposerPhotoHeadroomKernel.shared) -> ComposerPhotoHeadroom? {
        guard #available(iOS 18.0, *) else { return nil }
        guard let kernel, let data, ComposerPhotoHDRRule.carriesGainMap(data),
              let hdr = CIImage(data: data, options: [.applyOrientationProperty: true, .expandToHDR: true]),
              let sdr = CIImage(data: data, options: [.applyOrientationProperty: true]) else { return nil }
        let (haute, base) = (anchored(hdr), anchored(sdr))
        guard haute.extent.size == size, base.extent.size == size else { return nil }
        return ComposerPhotoHeadroom(hdr: haute, sdr: base, kernel: kernel)
    }

    /// La photo peinte (même géométrie que la prise), multipliée par son gain.
    func lifted(_ painted: CIImage) -> CIImage {
        kernel.apply(extent: painted.extent, arguments: [painted, hdr, sdr]) ?? painted
    }

    private static func anchored(_ image: CIImage) -> CIImage {
        image.transformed(by: CGAffineTransform(translationX: -image.extent.minX, y: -image.extent.minY))
    }
}

/// Ce que le peintre rend d'une photo : la base SDR, déjà rendue (l'écran, l'encodeur),
/// et le même graphe avec la lumière de la prise quand elle est HDR.
nonisolated struct ComposerPaintedPhoto {
    let image: CGImage
    let hdr: CIImage?
}

/// **Peindre puis encoder une photo, HDR compris** (OPUS-17) — « Terminé », la flèche ⬇︎
/// et la galerie du viseur passent par ici.
///
/// La base SDR est celle d'avant, au pixel près ; une prise HDR part avec une carte
/// de gain calculée par Core Image entre cette base et le même graphe éclairé
/// (`.hdrImage`) — la voie qui écrit une carte là où ImageIO refuse la requête ISO
/// (#12498). Tout échec retombe sur l'encodage SDR, jamais sur rien.
nonisolated enum ComposerPhotoRender {
    nonisolated struct Rendered: Sendable {
        let image: CGImage
        let data: Data?
    }

    @concurrent
    static func painted(_ photo: CGImage, take data: Data?, look: ComposerPhotoLook, framing: ComposerFraming,
                        aspect: CGFloat, person: CallFramePerson, date: Date,
                        scenes: any ComposerLookSceneProviding, overlay: ComposerTextOverlay? = nil) async -> Rendered? {
        let debut = ContinuousClock.now
        let lumiere = ComposerPhotoHeadroom.read(data, size: CGSize(width: photo.width, height: photo.height))
        guard let rendu = await ComposerLookPainter.renderPhoto(photo, look: look, framing: framing, aspect: aspect,
                                                                person: person, date: date, scenes: scenes,
                                                                overlay: overlay, headroom: lumiere) else { return nil }
        if let haute = rendu.hdr, let octets = ComposerHDRPhotoEncoding.encoded(rendu.image, hdr: haute, like: data) {
            Logger.media.info("HDR photo painted in \(ComposerPhotoHDRCost.milliseconds(since: debut), privacy: .public) ms")
            return Rendered(image: rendu.image, data: octets)
        }
        return Rendered(image: rendu.image, data: await ComposerPhotoEncoding.encode(rendu.image, like: data))
    }
}

/// Le coût du rendu HDR, en millisecondes, pour la recette sur iPhone (critère d'OPUS-17).
nonisolated enum ComposerPhotoHDRCost {
    static func milliseconds(since start: ContinuousClock.Instant) -> Int {
        let duree = ContinuousClock.now - start
        return Int(duree.components.seconds * 1000 + duree.components.attoseconds / 1_000_000_000_000_000)
    }
}

/// **L'encodeur d'une photo peinte HDR** (OPUS-17) : la base SDR avec les métadonnées
/// de la prise (`ComposerPhotoEncoding.metadata`), au type de la prise (HEIC, JPEG),
/// et sa carte de gain. `nil` sans carte écrite : l'appelant encode en SDR.
nonisolated enum ComposerHDRPhotoEncoding {
    static func encoded(_ sdr: CGImage, hdr: CIImage, like original: Data?, quality: CGFloat = 0.92,
                        context: CIContext = ComposerLookGPU.context) -> Data? {
        guard #available(iOS 18.0, *) else { return nil }
        let prise = original.flatMap { CGImageSourceCreateWithData($0 as CFData, nil) }
        let proprietes = (prise.flatMap { CGImageSourceCopyPropertiesAtIndex($0, 0, nil) as? [CFString: Any] } ?? [:])
            .filter { carriedKeys.contains($0.key) }
        let primaire = CIImage(cgImage: sdr)
            .settingProperties(ComposerPhotoEncoding.metadata(proprietes, for: sdr, quality: quality))
        let espace = ComposerPhotoLookRule.colorSpace(of: sdr)
        let options: [CIImageRepresentationOption: Any] = [
            .hdrImage: hdr.cropped(to: CGRect(x: 0, y: 0, width: sdr.width, height: sdr.height)),
            CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): quality,
        ]
        let heic = prise.flatMap { CGImageSourceGetType($0) }.flatMap { UTType($0 as String) }?.conforms(to: .heic) ?? false
        let octets = (heic ? context.heifRepresentation(of: primaire, format: .RGBA8, colorSpace: espace, options: options) : nil)
            ?? context.jpegRepresentation(of: primaire, colorSpace: espace, options: options)
        return octets.flatMap { ComposerPhotoHDRRule.carriesGainMap($0) ? $0 : nil }
    }

    /// Ce qui suit la photo : date, appareil, lieu, légende — jamais ce que la prise dit
    /// de SA carte de gain ou de ses dimensions, que l'encodeur réécrit.
    static var carriedKeys: Set<CFString> {
        [kCGImagePropertyExifDictionary, kCGImagePropertyTIFFDictionary,
         kCGImagePropertyGPSDictionary, kCGImagePropertyIPTCDictionary]
    }
}
