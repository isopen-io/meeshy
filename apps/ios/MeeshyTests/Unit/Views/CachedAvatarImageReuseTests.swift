import XCTest
import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// Une cellule du fil RECYCLÉE garde l'état SwiftUI de son avatar (`UIHostingConfiguration`) : la
/// même `CachedAvatarImage` reçoit l'adresse d'une autre personne. Le chargement lancé pour
/// l'ancienne adresse ne doit jamais poser son image une fois que la cellule montre quelqu'un
/// d'autre — sinon le portrait d'Awa s'affiche sur le nom de Bob, ou sur « Moi » (#24678).
@MainActor
final class CachedAvatarImageReuseTests: XCTestCase {

    private static let side: CGFloat = 100
    private static let awaURL = "https://avatars.example.test/awa-24678.jpg"
    private static let bobURL = "https://avatars.example.test/bob-24678.jpg"

    private final class AvatarSource: ObservableObject {
        @Published var url: String
        init(url: String) { self.url = url }
    }

    private struct ReusedCell: View {
        @ObservedObject var source: AvatarSource
        let loader: GatedAvatarLoader

        var body: some View {
            CachedAvatarImage(
                urlString: source.url,
                name: "Awa",
                size: CachedAvatarImageReuseTests.side,
                accentColor: "6366F1",
                imageLoader: loader
            )
            .frame(width: CachedAvatarImageReuseTests.side, height: CachedAvatarImageReuseTests.side)
            .background(Color.green)
            .ignoresSafeArea()
        }
    }

    private enum Shade: Equatable {
        case awa
        case bob
        case other(red: Int, green: Int, blue: Int)
    }

    private struct Harness {
        let window: UIWindow
        let source: AvatarSource
        let loader: GatedAvatarLoader
    }

    private func solid(_ color: UIColor) -> UIImage {
        UIGraphicsImageRenderer(size: CGSize(width: 8, height: 8)).image { context in
            color.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 8, height: 8))
        }
    }

    private func makeHarness() throws -> Harness {
        guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else {
            throw XCTSkip("aucune scène de fenêtre : l'avatar ne peut pas être rendu")
        }
        let loader = GatedAvatarLoader()
        let source = AvatarSource(url: Self.awaURL)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: Self.side, height: Self.side)
        let host = UIHostingController(rootView: ReusedCell(source: source, loader: loader))
        host.view.frame = window.bounds
        window.rootViewController = host
        window.isHidden = false
        host.view.layoutIfNeeded()
        return Harness(window: window, source: source, loader: loader)
    }

    /// La teinte au centre de l'avatar : rouge = le portrait d'Awa, bleu = celui de Bob.
    private func centerShade(of window: UIWindow) -> Shade {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let half = Self.side / 2
        let pixel = UIGraphicsImageRenderer(size: CGSize(width: 1, height: 1), format: format).image { _ in
            window.drawHierarchy(in: CGRect(x: -half, y: -half, width: Self.side, height: Self.side), afterScreenUpdates: true)
        }
        var rgba = [UInt8](repeating: 0, count: 4)
        let info = CGImageAlphaInfo.premultipliedLast.rawValue
        if let cg = pixel.cgImage,
           let context = CGContext(data: &rgba, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                                   space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: info) {
            context.draw(cg, in: CGRect(x: 0, y: 0, width: 1, height: 1))
        }
        let (red, green, blue) = (Int(rgba[0]), Int(rgba[1]), Int(rgba[2]))
        if red > 200 && green < 60 && blue < 60 { return .awa }
        if blue > 200 && red < 60 && green < 60 { return .bob }
        return .other(red: red, green: green, blue: blue)
    }

    private func waitUntil(_ condition: () -> Bool, timeout: TimeInterval = 3) {
        let deadline = Date().addingTimeInterval(timeout)
        while !condition() && Date() < deadline {
            RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        }
    }

    func test_loadAvatar_lateImageOfPreviousSenderAfterReuse_keepsCurrentSenderPortrait() throws {
        let harness = try makeHarness()
        defer { harness.window.isHidden = true }
        waitUntil { harness.loader.hasRequested("awa-24678") }
        XCTAssertTrue(harness.loader.hasRequested("awa-24678"), "le portrait d'Awa doit être demandé")

        harness.source.url = Self.bobURL
        waitUntil { harness.loader.hasRequested("bob-24678") }
        RunLoop.main.run(until: Date().addingTimeInterval(0.3))
        harness.loader.release("bob-24678", with: solid(.blue))
        waitUntil { self.centerShade(of: harness.window) == .bob }
        XCTAssertEqual(centerShade(of: harness.window), .bob, "la cellule recyclée montre Bob")

        harness.loader.release("awa-24678", with: solid(.red))
        RunLoop.main.run(until: Date().addingTimeInterval(0.8))

        XCTAssertEqual(centerShade(of: harness.window), .bob, "le portrait d'Awa, arrivé en retard, ne doit pas recouvrir Bob")
    }

    func test_loadAvatar_currentSenderPortraitArrivesLate_isShown() throws {
        let harness = try makeHarness()
        defer { harness.window.isHidden = true }
        waitUntil { harness.loader.hasRequested("awa-24678") }

        harness.loader.release("awa-24678", with: solid(.red))
        waitUntil { self.centerShade(of: harness.window) == .awa }

        XCTAssertEqual(centerShade(of: harness.window), .awa, "le portrait de l'auteur courant s'affiche")
    }
}

/// Chargeur dont chaque portrait attend qu'on le libère, même annulé, comme une requête partagée
/// du cache qui ne s'arrête pas pour un seul de ses demandeurs.
nonisolated private final class GatedAvatarLoader: MediaImageLoading, @unchecked Sendable {
    private struct Held {
        let url: String
        let continuation: CheckedContinuation<UIImage?, Never>
    }

    private let lock = NSLock()
    private var held: [Held] = []
    private var requested: [String] = []

    func hasRequested(_ key: String) -> Bool {
        lock.withLock { requested.contains { $0.contains(key) } }
    }

    func release(_ key: String, with image: UIImage) {
        let waiting = lock.withLock { () -> [Held] in
            let matching = held.filter { $0.url.contains(key) }
            held.removeAll { $0.url.contains(key) }
            return matching
        }
        waiting.forEach { $0.continuation.resume(returning: image) }
    }

    func image(for urlString: String) async -> UIImage? {
        await image(for: urlString, maxPixelSize: 0)
    }

    func image(for urlString: String, maxPixelSize: CGFloat) async -> UIImage? {
        lock.withLock { requested.append(urlString) }
        return await withCheckedContinuation { continuation in
            lock.withLock { held.append(Held(url: urlString, continuation: continuation)) }
        }
    }

    func data(for urlString: String) async throws -> Data {
        throw URLError(.fileDoesNotExist)
    }

    func store(_ data: Data, for key: String) async {}

    func persistedFileURL(for key: String) async -> URL? { nil }
}
