import ImageIO
import UniformTypeIdentifiers
import XCTest
@testable import Meeshy

/// La vignette d'une image qui entre au Kernel (#25159) : un JPEG dont le grand côté fait 256 px, dans le
/// bon sens, tirée par ImageIO sans décoder l'image entière.
final class KernelThumbnailTests: XCTestCase {

    func test_aLargePhoto_givesAJPEG_whoseLongSideIs256() throws {
        let photo = try Self.photo(width: 1_600, height: 1_200, type: .jpeg)
        let thumbnail = try XCTUnwrap(KernelThumbnail.make(from: photo, mimeType: "image/jpeg"))
        XCTAssertEqual(thumbnail.prefix(3), Data([0xFF, 0xD8, 0xFF]), "la vignette est un JPEG")
        XCTAssertEqual(try Self.size(of: thumbnail), CGSize(width: 256, height: 192))
    }

    /// Une vignette EMBARQUÉE plus petite que 256 px ne suffit pas : la vignette se tire alors de l'image.
    func test_aPhotoWhoseEmbeddedThumbnailIsTooSmall_stillGivesA256Thumbnail() throws {
        let photo = try Self.photo(width: 2_000, height: 1_000, type: .jpeg, embeddedThumbnail: true)
        let thumbnail = try XCTUnwrap(KernelThumbnail.make(from: photo, mimeType: "image/jpeg"))
        XCTAssertEqual(try Self.size(of: thumbnail).width, 256)
    }

    /// L'orientation EXIF se respecte : une photo prise en portrait reste en portrait.
    func test_aRotatedPhoto_keepsItsOrientation() throws {
        let photo = try Self.photo(width: 800, height: 600, type: .jpeg, orientation: .right)
        let size = try Self.size(of: try XCTUnwrap(KernelThumbnail.make(from: photo, mimeType: "image/jpeg")))
        XCTAssertEqual(size, CGSize(width: 192, height: 256))
    }

    func test_aSmallPhoto_isNotEnlarged() throws {
        let photo = try Self.photo(width: 100, height: 50, type: .png)
        XCTAssertEqual(try Self.size(of: try XCTUnwrap(KernelThumbnail.make(from: photo, mimeType: "image/png"))),
                       CGSize(width: 100, height: 50))
    }

    func test_notAnImage_orUnreadable_givesNoThumbnail() {
        XCTAssertNil(KernelThumbnail.make(from: Data("bonjour".utf8), mimeType: "application/pdf"))
        XCTAssertNil(KernelThumbnail.make(from: Data(repeating: 7, count: 512), mimeType: "image/jpeg"))
    }

    // MARK: - Fabriques

    static func photo(width: Int, height: Int, type: UTType, embeddedThumbnail: Bool = false,
                      orientation: CGImagePropertyOrientation = .up) throws -> Data {
        guard let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                                      space: CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { throw URLError(.cannotCreateFile) }
        context.setFillColor(CGColor(red: 0.2, green: 0.4, blue: 0.9, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        context.setFillColor(CGColor(red: 0.9, green: 0.3, blue: 0.1, alpha: 1))
        context.fillEllipse(in: CGRect(x: 0, y: 0, width: width / 2, height: height / 2))
        guard let image = context.makeImage() else { throw URLError(.cannotCreateFile) }
        let output = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(output, type.identifier as CFString, 1, nil) else {
            throw URLError(.cannotCreateFile)
        }
        let properties: [CFString: Any] = [
            kCGImageDestinationEmbedThumbnail: embeddedThumbnail,
            kCGImagePropertyOrientation: orientation.rawValue,
        ]
        CGImageDestinationAddImage(destination, image, properties as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { throw URLError(.cannotCreateFile) }
        return output as Data
    }

    static func size(of jpeg: Data) throws -> CGSize {
        guard let source = CGImageSourceCreateWithData(jpeg as CFData, nil),
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { throw URLError(.cannotDecodeContentData) }
        return CGSize(width: image.width, height: image.height)
    }
}
