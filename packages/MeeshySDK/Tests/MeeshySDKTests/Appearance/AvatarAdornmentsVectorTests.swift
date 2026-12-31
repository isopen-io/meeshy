import Foundation
import Testing
@testable import MeeshySDK

/// Rejeu iOS de `packages/shared/design/appearance/avatar-adornments-fixtures.json` (#22621, #22622) :
/// ce que porte un avatar a la taille et la place que la loi TypeScript lui donne. Sur divergence, le TS a raison.
@Suite("Ornements d'avatar — la loi rejouée sur les fixtures partagées")
struct AvatarAdornmentsVectorTests {

    private struct Point: Decodable {
        let x: Double
        let y: Double
    }

    private struct Input: Decodable {
        let nominal: Double
        let outerRadius: Double?
        let here: Bool?
    }

    private struct Expected: Decodable {
        struct Presence: Decodable { let diameter: Double; let center: Point }
        struct Mood: Decodable { let drawn: Bool; let side: Double; let glyph: Double; let overhang: Double }
        struct CircleBadge: Decodable { let drawn: Bool; let diameter: Double; let glyph: Double; let center: Point }
        struct Peek: Decodable { let drawn: Bool; let diameter: Double; let glyph: Double; let center: Point }
        struct Battery: Decodable { let drawn: Bool; let iconWidth: Double; let iconHeight: Double; let showsLevel: Bool; let offset: Point }
        struct Phone: Decodable { let drawn: Bool; let glyph: Double; let offset: Point }
        struct Orbit: Decodable { let drawn: Bool; let fontSize: Double; let radius: Double; let side: Double; let reach: Double }

        let rim: Double
        let presence: Presence
        let mood: Mood
        let circle: CircleBadge
        let peek: Peek
        let battery: Battery
        let phone: Phone
        let orbit: Orbit
    }

    private struct Case: Decodable {
        let name: String
        let input: Input
        let expected: Expected
    }

    private struct Fixtures: Decodable {
        let cases: [Case]
    }

    private static var fixturesURL: URL {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<6 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("packages/shared/design/appearance/avatar-adornments-fixtures.json")
    }

    private static func load() throws -> [Case] {
        try JSONDecoder().decode(Fixtures.self, from: Data(contentsOf: fixturesURL)).cases
    }

    private static func numbers(_ value: AvatarAdornments) -> [Double] {
        [
            value.rim,
            value.presence.diameter, value.presence.center.x, value.presence.center.y,
            value.mood.side, value.mood.glyph, value.mood.overhang,
            value.circle.diameter, value.circle.glyph, value.circle.center.x, value.circle.center.y,
            value.peek.diameter, value.peek.glyph, value.peek.center.x, value.peek.center.y,
            value.battery.iconWidth, value.battery.iconHeight, value.battery.offset.x, value.battery.offset.y,
            value.phone.glyph, value.phone.offset.x, value.phone.offset.y,
            value.orbit.fontSize, value.orbit.radius, value.orbit.side, value.orbit.reach,
        ]
    }

    private static func numbers(_ value: Expected) -> [Double] {
        [
            value.rim,
            value.presence.diameter, value.presence.center.x, value.presence.center.y,
            value.mood.side, value.mood.glyph, value.mood.overhang,
            value.circle.diameter, value.circle.glyph, value.circle.center.x, value.circle.center.y,
            value.peek.diameter, value.peek.glyph, value.peek.center.x, value.peek.center.y,
            value.battery.iconWidth, value.battery.iconHeight, value.battery.offset.x, value.battery.offset.y,
            value.phone.glyph, value.phone.offset.x, value.phone.offset.y,
            value.orbit.fontSize, value.orbit.radius, value.orbit.side, value.orbit.reach,
        ]
    }

    private static func flags(_ value: AvatarAdornments) -> [Bool] {
        [value.mood.drawn, value.circle.drawn, value.peek.drawn, value.battery.drawn, value.battery.showsLevel, value.phone.drawn, value.orbit.drawn]
    }

    private static func flags(_ value: Expected) -> [Bool] {
        [value.mood.drawn, value.circle.drawn, value.peek.drawn, value.battery.drawn, value.battery.showsLevel, value.phone.drawn, value.orbit.drawn]
    }

    @Test("chaque cas rend les tailles, les ancres et les seuils de la loi TypeScript")
    func everyCaseMatches() throws {
        let cases = try Self.load()
        #expect(cases.count >= 120)
        let failures = cases.filter { entry in
            let resolved = AvatarAdornments.resolve(
                nominal: entry.input.nominal,
                outerRadius: entry.input.outerRadius,
                here: entry.input.here ?? false
            )
            let sameNumbers = zip(Self.numbers(resolved), Self.numbers(entry.expected)).allSatisfy { abs($0 - $1) <= 0.00011 }
            return !sameNumbers || Self.flags(resolved) != Self.flags(entry.expected)
        }.map { "« \($0.name) »" }
        #expect(failures.isEmpty, "\(failures.count) cas divergent(s) : \(failures.joined(separator: ", "))")
    }

    @Test("la décoration écarte chaque badge et l'orbite, et n'en redimensionne aucun (#20532)")
    func decorationMovesEveryBadgeAndResizesNone() {
        let bare = AvatarAdornments.resolve(nominal: 44)
        let framed = AvatarAdornments.resolve(nominal: 44, outerRadius: 36)
        #expect(framed.presence.diameter == bare.presence.diameter)
        #expect(framed.mood.side == bare.mood.side)
        #expect(framed.circle.diameter == bare.circle.diameter)
        #expect(framed.peek.diameter == bare.peek.diameter)
        #expect(framed.battery.iconWidth == bare.battery.iconWidth)
        #expect(framed.phone.glyph == bare.phone.glyph)
        #expect(framed.presence.center.x > bare.presence.center.x)
        #expect(framed.mood.overhang > bare.mood.overhang)
        #expect(framed.circle.center.x < bare.circle.center.x)
        #expect(framed.peek.center.y < bare.peek.center.y)
        #expect(framed.battery.offset.x < bare.battery.offset.x)
        #expect(framed.phone.offset.x < bare.phone.offset.x)
        #expect(framed.orbit.radius > bare.orbit.radius)
    }
}
