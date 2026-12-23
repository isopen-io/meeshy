import Foundation
import CoreGraphics
import ImageIO

/// **Le sous-échantillonneur ImageIO unique (#11845).**
///
/// Quinze fichiers réécrivaient leurs options de `CGImageSourceCreateThumbnailAtIndex`,
/// avec des écarts qu'aucun ne disait. Les règles vivent ici :
/// - la transformée EXIF est TOUJOURS appliquée : une photo prise téléphone
///   tourné sort debout ;
/// - la vignette est TOUJOURS calculée depuis l'image, jamais la vignette
///   embarquée (souvent 160 px, floue une fois agrandie) ;
/// - la source ne garde pas de cache de décodage (`kCGImageSourceShouldCache`) ;
/// - `decodeImmediately` force le décodage ICI — à réserver à l'appelant qui
///   connaît la taille AFFICHÉE et tourne hors du fil principal (#9872) ; sinon
///   le bitmap se décode au premier dessin.
///
/// Le plafond par tier d'appareil reste à l'appelant (`DecodedBitmapStore`) : la
/// brique borne ce qu'on lui demande, elle ne décide pas de la taille.
///
/// Une seule exception à la transformée, DÉCLARÉE par l'appelant :
/// `keepsStoredOrientation`, pour un encodeur qui réécrit l'orientation EXIF à
/// côté des pixels — une photo HDR dont la carte de gain est relative aux
/// pixels STOCKÉS (#11847). Un affichage ne la demande jamais.
///
/// Et une seconde, DÉCLARÉE elle aussi : `allowsEmbeddedThumbnail`, pour la
/// vignette scellée du Kernel (#25159), qui prend la vignette EMBARQUÉE d'une
/// photo plutôt que de décoder l'image entière, et vérifie elle-même qu'elle est
/// assez grande. Un affichage ne la demande jamais non plus.
public enum ImageDownsampler {
    public static func options(maxPixelSize: CGFloat, decodeImmediately: Bool,
                               keepsStoredOrientation: Bool = false,
                               allowsEmbeddedThumbnail: Bool = false) -> CFDictionary {
        let origin = allowsEmbeddedThumbnail
            ? kCGImageSourceCreateThumbnailFromImageIfAbsent
            : kCGImageSourceCreateThumbnailFromImageAlways
        return [
            kCGImageSourceShouldCache: false,
            kCGImageSourceShouldCacheImmediately: decodeImmediately,
            origin: true,
            kCGImageSourceCreateThumbnailWithTransform: !keepsStoredOrientation,
            kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
        ] as CFDictionary
    }

    public static func thumbnail(source: CGImageSource, index: Int = 0,
                                 maxPixelSize: CGFloat, decodeImmediately: Bool,
                                 keepsStoredOrientation: Bool = false,
                                 allowsEmbeddedThumbnail: Bool = false) -> CGImage? {
        CGImageSourceCreateThumbnailAtIndex(source, index,
                                            options(maxPixelSize: maxPixelSize, decodeImmediately: decodeImmediately,
                                                    keepsStoredOrientation: keepsStoredOrientation,
                                                    allowsEmbeddedThumbnail: allowsEmbeddedThumbnail))
    }

    public static func thumbnail(data: Data, maxPixelSize: CGFloat, decodeImmediately: Bool) -> CGImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, sourceOptions) else { return nil }
        return thumbnail(source: source, maxPixelSize: maxPixelSize, decodeImmediately: decodeImmediately)
    }

    /// Lit le fichier sans en recopier les octets en mémoire.
    public static func thumbnail(fileURL: URL, maxPixelSize: CGFloat, decodeImmediately: Bool) -> CGImage? {
        guard let source = CGImageSourceCreateWithURL(fileURL as CFURL, sourceOptions) else { return nil }
        return thumbnail(source: source, maxPixelSize: maxPixelSize, decodeImmediately: decodeImmediately)
    }

    private static var sourceOptions: CFDictionary {
        [kCGImageSourceShouldCache: false] as CFDictionary
    }
}
