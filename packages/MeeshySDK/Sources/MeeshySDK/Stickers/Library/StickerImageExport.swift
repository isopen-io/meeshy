import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// **« Copier » un sticker produit ses octets À LA VOLÉE, jamais stockés** (#23150) : un PNG pour une image
/// fixe, un GIF pour une animation — les deux formats que toute app tierce sait coller. Rien n'est écrit sur
/// disque : les octets vivent le temps de rejoindre le presse-papier.
public enum StickerImageExport {

    /// Le PNG d'une image, canal alpha compris.
    public static func png(_ image: CGImage) -> Data? {
        encode([image], type: UTType.png, frameDelay: nil)
    }

    /// Le GIF animé de ces images, en boucle, chacune affichée `frameDelay` secondes. Une seule image donne un
    /// GIF fixe ; aucune image, rien.
    public static func gif(_ frames: [CGImage], frameDelay: Double) -> Data? {
        encode(frames, type: UTType.gif, frameDelay: max(0.02, frameDelay))
    }

    private static func encode(_ frames: [CGImage], type: UTType, frameDelay: Double?) -> Data? {
        guard !frames.isEmpty else { return nil }
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(data as CFMutableData, type.identifier as CFString, frames.count, nil) else {
            return nil
        }
        if let frameDelay {
            let loop = [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFLoopCount: 0]] as CFDictionary
            CGImageDestinationSetProperties(destination, loop)
            let delay = [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFDelayTime: frameDelay]] as CFDictionary
            frames.forEach { CGImageDestinationAddImage(destination, $0, delay) }
        } else {
            frames.forEach { CGImageDestinationAddImage(destination, $0, nil) }
        }
        guard CGImageDestinationFinalize(destination) else { return nil }
        return data as Data
    }
}

/// **Sticker ou photo, décidé par la FORME** (#23150) : une image dont le pourtour est transparent est un sujet
/// détouré, donc un sticker ; une image opaque jusqu'au bord est une photo. Entre les deux, on ne tranche pas —
/// et l'app propose « Garder comme sticker », choix par défaut.
public enum StickerShapeVerdict: Equatable, Sendable {
    case sticker
    case photo
    case undecided

    /// La part du pourtour transparente au-delà de laquelle l'image est un sujet détouré.
    static let stickerBorderShare = 0.5
    /// Le côté de la vignette sur laquelle le pourtour est lu : le verdict ne dépend pas de la résolution.
    static let probeSide = 32

    public static func classify(_ image: CGImage) -> StickerShapeVerdict {
        guard let alphas = borderAlphas(image), !alphas.isEmpty else { return .undecided }
        let transparent = alphas.filter { $0 < 16 }.count
        let share = Double(transparent) / Double(alphas.count)
        if share >= stickerBorderShare { return .sticker }
        if transparent == 0 && alphas.allSatisfy({ $0 > 239 }) { return .photo }
        return .undecided
    }

    /// Les alphas des pixels du pourtour d'une vignette `probeSide` × `probeSide`, en RGBA prémultiplié.
    private static func borderAlphas(_ image: CGImage) -> [UInt8]? {
        let side = probeSide
        var pixels = [UInt8](repeating: 0, count: side * side * 4)
        let drawn: Bool = pixels.withUnsafeMutableBytes { buffer in
            guard let context = CGContext(data: buffer.baseAddress, width: side, height: side, bitsPerComponent: 8,
                                          bytesPerRow: side * 4, space: CGColorSpaceCreateDeviceRGB(),
                                          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
            context.clear(CGRect(x: 0, y: 0, width: side, height: side))
            context.draw(image, in: CGRect(x: 0, y: 0, width: side, height: side))
            return true
        }
        guard drawn else { return nil }
        let border = (0..<side).flatMap { index in [(index, 0), (index, side - 1), (0, index), (side - 1, index)] }
        return border.map { x, y in pixels[(y * side + x) * 4 + 3] }
    }
}
