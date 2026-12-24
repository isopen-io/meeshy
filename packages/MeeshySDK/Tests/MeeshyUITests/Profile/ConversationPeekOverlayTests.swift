import SwiftUI
import XCTest
@testable import MeeshyUI
@testable import MeeshySDK

/// #26257 — 👀 sur l'avatar d'une conversation épiée : il se peint tant que la source le dit, au coin de la loi, et
/// disparaît avec elle.
@MainActor
final class ConversationPeekOverlayTests: XCTestCase {

    private static let footprint: CGFloat = 44
    private static let canvas: CGFloat = 88

    // MARK: - Quand il se peint

    func test_paints_aKnownConversation_onAnAvatarLargeEnough() {
        XCTAssertTrue(ConversationPeekOverlay.paints(conversationId: "c1", avatarSize: 52))
        XCTAssertTrue(ConversationPeekOverlay.paints(conversationId: "c1", avatarSize: 28))
        XCTAssertFalse(ConversationPeekOverlay.paints(conversationId: "c1", avatarSize: 27))
        XCTAssertFalse(ConversationPeekOverlay.paints(conversationId: nil, avatarSize: 52))
        XCTAssertFalse(ConversationPeekOverlay.paints(conversationId: "", avatarSize: 52))
    }

    // MARK: - Ce qui se voit

    func test_face_paintsTheEyes_atTheTopTrailingCorner_onlyWhilePeeked() throws {
        XCTAssertEqual(try inkedCorners(isPeeked: true), [.topTrailing])
        XCTAssertEqual(try inkedCorners(isPeeked: false), [], "👀 part avec l'épieur, sans trace")
    }

    func test_face_mirrorsInRightToLeft() throws {
        XCTAssertEqual(try inkedCorners(isPeeked: true, direction: .rightToLeft), [.topLeading])
    }

    func test_badge_isAlwaysTheEyes() {
        XCTAssertEqual(ConversationPeekBadge.glyph, "👀")
    }

    func test_environment_withoutSource_saysNobodyPeeks() {
        XCTAssertNil(EnvironmentValues().conversationPeekSource)
    }

    // MARK: - Le banc

    private enum Corner: Equatable { case topLeading, topTrailing, bottomLeading, bottomTrailing }

    /// Les coins de l'empreinte où quelque chose est peint, lus sur les pixels au centre de chaque coin de la loi.
    private func inkedCorners(isPeeked: Bool, direction: LayoutDirection = .leftToRight) throws -> [Corner] {
        let layout = AvatarBadgeLayout(footprint: Self.footprint)
        let renderer = ImageRenderer(content: Color.clear
            .frame(width: Self.footprint, height: Self.footprint)
            .overlay { ConversationPeekFace(isPeeked: isPeeked, layout: layout) }
            .frame(width: Self.canvas, height: Self.canvas)
            .environment(\.layoutDirection, direction))
        renderer.scale = 1
        let image = try XCTUnwrap(renderer.uiImage)
        let origin = (Self.canvas - Self.footprint) / 2
        let far = layout.peekCenter.x
        let near = layout.peekCenter.y
        let probes: [(Corner, CGPoint)] = [
            (.topLeading, CGPoint(x: near, y: near)), (.topTrailing, CGPoint(x: far, y: near)),
            (.bottomLeading, CGPoint(x: near, y: far)), (.bottomTrailing, CGPoint(x: far, y: far)),
        ]
        return probes.filter { isInked(image, at: CGPoint(x: origin + $0.1.x, y: origin + $0.1.y)) }.map(\.0)
    }

    private func isInked(_ image: UIImage, at point: CGPoint) -> Bool {
        guard let source = image.cgImage else { return false }
        var pixel: [UInt8] = [0, 0, 0, 0]
        guard let context = CGContext(data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                                      space: CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
        context.draw(source, in: CGRect(x: -point.x, y: point.y - CGFloat(source.height) + 1,
                                        width: CGFloat(source.width), height: CGFloat(source.height)))
        return pixel[3] > 40
    }
}
