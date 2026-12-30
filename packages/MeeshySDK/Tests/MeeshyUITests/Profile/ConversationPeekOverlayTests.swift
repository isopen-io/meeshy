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

    // MARK: - Ce qui se touche (#26295)

    func test_overlay_isAMereSign_unlessTheHostOpensIt() {
        XCTAssertNil(ConversationPeekOverlay(conversationId: "c1", avatarSize: 44).onOpen,
                     "une surface de sélection garde son geste")

        var opened = 0
        ConversationPeekOverlay(conversationId: "c1", avatarSize: 44, onOpen: { opened += 1 }).onOpen?()
        XCTAssertEqual(opened, 1)
    }

    func test_target_isLargeEnoughForAFinger_andLeavesTheRestOfTheAvatar() {
        XCTAssertGreaterThanOrEqual(ConversationPeekTarget.side, 44)
        for footprint: CGFloat in [44, 52] {
            let layout = AvatarBadgeLayout(footprint: footprint)
            let reach = ConversationPeekTarget.side / 2

            XCTAssertGreaterThan(layout.footprint, layout.peekCenter.y + reach, "le bas de l'avatar garde son toucher")
            XCTAssertGreaterThan(layout.peekCenter.x - reach, 0, "le côté début de l'avatar garde son toucher")
        }
    }

    /// Le doigt posé au milieu de l'avatar ouvre la fiche, posé sur 👀 il dit qui épie — en lecture de droite à gauche aussi.
    func test_touchShape_takesTheGlyph_neverTheMiddleOfTheAvatar() {
        for footprint: CGFloat in [44, 52] {
            let layout = AvatarBadgeLayout(footprint: footprint)
            let side = ConversationPeekTarget.side
            for isMirrored in [false, true] {
                let glyph = CGPoint(x: isMirrored ? footprint - layout.peekCenter.x : layout.peekCenter.x, y: layout.peekCenter.y)
                let zone = CGRect(x: glyph.x - side / 2, y: glyph.y - side / 2, width: side, height: side)
                let shape = ConversationPeekTouchShape(reach: layout.peekReach, isMirrored: isMirrored).path(in: zone)
                let half = layout.peekDiameter / 2 - 1

                XCTAssertTrue(shape.contains(glyph))
                for corner in [CGPoint(x: glyph.x - half, y: glyph.y), CGPoint(x: glyph.x + half, y: glyph.y),
                               CGPoint(x: glyph.x, y: glyph.y - half), CGPoint(x: glyph.x, y: glyph.y + half)] {
                    XCTAssertTrue(shape.contains(corner), "👀 se touche jusqu'à son bord")
                }
                XCTAssertFalse(shape.contains(CGPoint(x: footprint / 2, y: footprint / 2)), "le visage garde son geste")
            }
        }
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
