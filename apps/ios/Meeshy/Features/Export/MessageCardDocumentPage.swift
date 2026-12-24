import Foundation
import PDFKit
import UIKit
import MeeshySDK

/// **La première page d'un document, peinte dans l'app** (#26305). Le générateur de vignettes du système n'est pas
/// appelé : il lirait le clair d'une pièce chiffrée hors du processus, et garderait sa vignette.
nonisolated enum MessageCardDocumentPage {
    static let width: CGFloat = 1080

    static func image(of file: URL, mimeType: String) -> CGImage? {
        MessageCardDocument.isPDF(mimeType: mimeType) ? pdf(file) : text(file)
    }

    private static func pdf(_ file: URL) -> CGImage? {
        guard let document = PDFDocument(url: file), !document.isLocked, let page = document.page(at: 0) else { return nil }
        let bounds = page.bounds(for: .cropBox)
        let turned = page.rotation % 180 != 0
        let side = turned ? CGSize(width: bounds.height, height: bounds.width) : bounds.size
        guard side.width > 0, side.height > 0 else { return nil }
        let size = CGSize(width: width, height: min(width * side.height / side.width, width * 4))
        return page.thumbnail(of: size, for: .cropBox).cgImage
    }

    private static func text(_ file: URL) -> CGImage? {
        guard let handle = try? FileHandle(forReadingFrom: file) else { return nil }
        defer { try? handle.close() }
        guard let bytes = try? handle.read(upToCount: MessageCardDocument.maxTextBytes),
              let text = MessageCardDocument.text(of: bytes) else { return nil }
        let size = CGSize(width: width, height: width / MessageCardDocument.pageAspect)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        return UIGraphicsImageRenderer(size: size, format: format).image { context in
            UIColor.white.setFill()
            context.fill(CGRect(origin: .zero, size: size))
            NSAttributedString(string: text, attributes: [
                .font: UIFont.monospacedSystemFont(ofSize: 26, weight: .regular), .foregroundColor: UIColor.black
            ]).draw(with: CGRect(origin: .zero, size: size).insetBy(dx: 72, dy: 72), options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine], context: nil)
        }.cgImage
    }
}
