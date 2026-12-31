import ImageIO
import MeeshySDK
import MeeshyUI
import SwiftUI
import UniformTypeIdentifiers

// N11 retiré (#23117) : My Kernel n'a plus de porte vers la pellicule ni l'app Fichiers. On y ajoute par l'appui
// long « Ajouter au Kernel » (Galerie, onglet Meeshy, pièces de la zone), qui passe par la feuille G6
// (`KernelKeepSheet`). Ce fichier garde les aides de nommage et de vignette que G6 partage.

/// Le nom d'un élément qui n'en livre aucun (pellicule, URL de publication) :
/// son genre et l'instant de l'ajout, numéroté au-delà du premier.
nonisolated enum KernelIncomingName {
    static var photoWord: String { String(localized: "kernel.add.name.photo", defaultValue: "Photo") }
    static var videoWord: String { String(localized: "kernel.add.name.video", defaultValue: "Vidéo") }
    static var audioWord: String { String(localized: "kernel.add.name.audio", defaultValue: "Audio") }
    static var documentWord: String { String(localized: "kernel.add.name.document", defaultValue: "Document") }

    /// Le mot qui dit le genre : une photo, une vidéo, un audio, un document —
    /// jamais « Photo » pour un PDF.
    static func word(for category: KernelCategory) -> String {
        switch category {
        case .image: photoWord
        case .video: videoWord
        case .audio: audioWord
        case .document: documentWord
        }
    }

    /// Numéroté (« (2) », « (3) »…) seulement si le nom est déjà pris : deux
    /// sélections de la même seconde ne se répètent pas, un élément sauté ne
    /// laisse pas de trou.
    static func libraryItem(mimeType: String, fileExtension: String, at date: Date, taken: Set<String>,
                            timeZone: TimeZone = .current) -> String {
        let word = word(for: KernelCategory.inferred(fromMimeType: mimeType))
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let c = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: date)
        let stamp = String(format: "%04d-%02d-%02d %02d.%02d.%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0, c.hour ?? 0, c.minute ?? 0, c.second ?? 0)
        return free("\(word) \(stamp)", extension: fileExtension, taken: taken)
    }

    /// Un texte ou un lien reçu d'une autre app (#26192, miroir de `KernelSharedText` d'Android) : sa première ligne, sans
    /// protocole ni caractère qu'un nom de fichier refuse. `nil` quand rien n'en reste.
    static func text(_ text: String) -> String? {
        let lines = text.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }
        guard let line = lines.first(where: { !$0.isEmpty }) else { return nil }
        let name = line
            .replacingOccurrences(of: "^https?://(www\\.)?", with: "", options: [.regularExpression, .caseInsensitive])
            .replacingOccurrences(of: "[\\p{Cc}\\p{Cf}/\\\\:*?\"<>|\\s]+", with: " ", options: .regularExpression)
        let edges = CharacterSet(charactersIn: " .")
        let short = String(name.trimmingCharacters(in: edges).prefix(48)).trimmingCharacters(in: edges)
        return short.isEmpty ? nil : "\(short).txt"
    }

    /// Le même nom, numéroté avant son extension s'il est déjà pris (#26139). Une extension porte une lettre : les
    /// secondes d'un nom horodaté n'en sont pas une.
    static func free(_ name: String, taken: Set<String>) -> String {
        let ext = (name as NSString).pathExtension
        guard ext.contains(where: \.isLetter) else { return free(name, extension: "", taken: taken) }
        return free((name as NSString).deletingPathExtension, extension: ext, taken: taken)
    }

    /// Un lot rangé ensemble ne répète aucun nom, dans l'ordre du choix ; chaque élément garde son identité.
    static func distinct(_ items: [KernelIncoming]) -> [KernelIncoming] {
        items.reduce(into: (named: [KernelIncoming](), taken: Set<String>())) { batch, item in
            var item = item
            item.name = free(item.name, taken: batch.taken)
            batch.taken.insert(item.name)
            batch.named.append(item)
        }.named
    }

    private static func free(_ base: String, extension fileExtension: String, taken: Set<String>) -> String {
        let ext = fileExtension.isEmpty ? "" : ".\(fileExtension)"
        let rank = sequence(first: 2) { $0 + 1 }.first { !taken.contains("\(base) (\($0))\(ext)") } ?? 2
        return taken.contains("\(base)\(ext)") ? "\(base) (\(rank))\(ext)" : "\(base)\(ext)"
    }
}

nonisolated extension KernelIncomingName {
    /// Le nom qu'une personne a choisi ; `nil` pour celui qu'une app a fabriqué (« compressed_<UUID>.mp4 ») : l'élément se
    /// nomme alors par son genre et son instant. Un document garde le mot qui précède son identifiant.
    static func chosen(_ name: String, mimeType: String) -> String? {
        let name = ImportedCopyName.chosenName(in: name) ?? name
        let stem = (name as NSString).deletingPathExtension
        guard !stem.isEmpty, !isIdentifier(stem) else { return nil }
        let isDocument = KernelCategory.inferred(fromMimeType: mimeType) == .document
        return isDocument || !endsWithUUID(stem) ? name : nil
    }

    private static func isIdentifier(_ stem: String) -> Bool {
        UUID(uuidString: stem) != nil || (stem.count >= 24 && stem.allSatisfy(\.isHexDigit))
    }

    private static func endsWithUUID(_ stem: String) -> Bool {
        UUID(uuidString: String(stem.suffix(36))) != nil
    }
}

nonisolated extension KernelKeptPiece {
    /// Le nom d'une pièce d'un message gardé, s'il a été choisi par une personne.
    var chosenName: String? { name.flatMap { KernelIncomingName.chosen($0, mimeType: mimeType) } }
}

nonisolated extension KernelManifest {
    /// Le nom montré, et celui sous lequel une copie part.
    var shownName: String { shownName(in: .current) }

    func shownName(in timeZone: TimeZone) -> String {
        if let chosen = KernelIncomingName.chosen(name, mimeType: mimeType) { return chosen }
        let named = (name as NSString).pathExtension
        let ext = named.isEmpty ? UTType(mimeType: mimeType)?.preferredFilenameExtension ?? "" : named
        return KernelIncomingName.libraryItem(mimeType: mimeType, fileExtension: ext, at: addedAt, taken: [], timeZone: timeZone)
    }
}

/// La vignette JPEG d'une image (grand côté 256 px, jamais agrandie), scellée ensuite dans le manifeste. ImageIO
/// la lit sans décoder l'image entière (#25159) : la vignette EMBARQUÉE d'une photo quand elle est assez grande,
/// sinon une version sous-échantillonnée par le décodeur, dans le sens de l'orientation EXIF.
nonisolated enum KernelThumbnail {
    static let side = 256

    static func make(from data: Data, mimeType: String) -> Data? {
        let interval = KernelSignpost.begin(.thumbnail)
        defer { KernelSignpost.end(interval) }
        guard mimeType.hasPrefix("image/"),
              let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
              let image = thumbnail(of: source) else { return nil }
        return jpeg(image)
    }

    private static func thumbnail(of source: CGImageSource) -> CGImage? {
        let wanted = min(side, longSide(of: source) ?? side)
        if let embedded = ImageDownsampler.thumbnail(source: source, maxPixelSize: CGFloat(side), decodeImmediately: true,
                                                     allowsEmbeddedThumbnail: true),
           max(embedded.width, embedded.height) >= wanted {
            return embedded
        }
        return ImageDownsampler.thumbnail(source: source, maxPixelSize: CGFloat(side), decodeImmediately: true)
    }

    private static func longSide(of source: CGImageSource) -> Int? {
        guard let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? Int,
              let height = properties[kCGImagePropertyPixelHeight] as? Int else { return nil }
        return max(width, height)
    }

    static func jpeg(_ image: CGImage, quality: Double = 0.7) -> Data? {
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(output, UTType.jpeg.identifier as CFString, 1, nil) else {
            return nil
        }
        CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        return CGImageDestinationFinalize(destination) ? output as Data : nil
    }
}
