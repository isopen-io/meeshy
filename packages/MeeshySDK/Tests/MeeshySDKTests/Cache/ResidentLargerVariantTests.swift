import XCTest
import UIKit
@testable import MeeshySDK

/// **Une variante résidente plus grande sert une demande plus petite** (#24171).
///
/// La ligne de liste décode l'avatar du pair au palier 256 ; la bulle de la
/// conversation qu'on ouvre le demande au palier 128. Sans repli, la bulle ne
/// trouvait rien en mémoire et redécodait le fichier sur le fil principal,
/// pendant le dimensionnement des cellules de la première image (iPhone,
/// Release). Une variante plus grande s'affiche à l'identique, réduite ; une
/// variante plus PETITE ne sert jamais une demande plus grande.
final class ResidentLargerVariantTests: XCTestCase {

    private func makeStore() -> DiskCacheStore {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("ResidentLargerVariant-\(UUID().uuidString)", isDirectory: true)
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: directory) }
        return DiskCacheStore(policy: .mediaImages, baseDirectory: directory)
    }

    private func jpeg(side: CGFloat) throws -> Data {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let image = UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).image { context in
            UIColor.systemIndigo.setFill()
            context.fill(CGRect(x: 0, y: 0, width: side, height: side))
        }
        return try XCTUnwrap(image.jpegData(compressionQuality: 0.8))
    }

    func test_aSmallerRequest_isServedTheResidentLargerVariant_withoutANewDecode() async throws {
        let store = makeStore()
        let key = "https://example.com/avatar-\(UUID().uuidString).jpg"
        await store.save(try jpeg(side: 1_000), for: key)
        _ = store.warmedImage(for: key, maxPixelSize: 156)

        let served = DiskCacheStore.cachedImage(for: key, maxPixelSize: 84)

        XCTAssertEqual(served?.cgImage?.width, 256, "la bulle reçoit la variante 256 de la ligne de liste")
        let smallSlot = DecodedBitmapStore.cacheKey(fileKey: DiskCacheStore.fileKey(for: key), bucket: 128)
        XCTAssertNil(DecodedBitmapStore.image(forKey: smallSlot), "aucun second décodage au palier 128")
    }

    func test_aLargerRequest_isNeverServedASmallerVariant() async throws {
        let store = makeStore()
        let key = "https://example.com/avatar-\(UUID().uuidString).jpg"
        await store.save(try jpeg(side: 1_000), for: key)
        _ = store.warmedImage(for: key, maxPixelSize: 84)

        XCTAssertNil(DiskCacheStore.cachedImage(for: key, maxPixelSize: 600))
    }

    func test_theResidentFullFormatSlot_servesASizedRequest() async throws {
        let store = makeStore()
        let key = "https://example.com/photo-\(UUID().uuidString).jpg"
        await store.save(try jpeg(side: 1_400), for: key)
        _ = store.warmedImage(for: key)

        XCTAssertNotNil(DiskCacheStore.cachedImage(for: key, maxPixelSize: 84))
    }
}
