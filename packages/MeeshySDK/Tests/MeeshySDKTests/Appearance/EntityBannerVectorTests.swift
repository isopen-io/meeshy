import Foundation
import Testing
@testable import MeeshySDK

/// Rejeu iOS de `packages/shared/design/appearance/entity-banner-fixtures.json` (#22624) : la bannière d'une entité
/// a la hauteur que la loi TypeScript lui donne sur chaque surface. Sur divergence, le TS a raison.
@Suite("Bannière d'entité — la loi rejouée sur les fixtures partagées")
struct EntityBannerVectorTests {

    private struct Input: Decodable {
        let surface: String
        let width: Double
        let avatar: Double?
    }

    private struct Expected: Decodable {
        let height: Double
        let minHeight: Double
        let maxHeight: Double
        let aspect: Double
        let avatarOverlap: Double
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
        return url.appendingPathComponent("packages/shared/design/appearance/entity-banner-fixtures.json")
    }

    private static func load() throws -> [Case] {
        try JSONDecoder().decode(Fixtures.self, from: Data(contentsOf: fixturesURL)).cases
    }

    private static func numbers(_ value: EntityBanner) -> [Double] {
        [value.height, value.minHeight, value.maxHeight, value.aspect, value.avatarOverlap]
    }

    private static func numbers(_ value: Expected) -> [Double] {
        [value.height, value.minHeight, value.maxHeight, value.aspect, value.avatarOverlap]
    }

    @Test("chaque cas rend la hauteur, les bornes et la morsure d'avatar de la loi TypeScript")
    func everyCaseMatches() throws {
        let cases = try Self.load()
        #expect(cases.count >= 100)
        let failures = cases.filter { entry in
            guard let surface = EntityBannerSurface(rawValue: entry.input.surface) else { return true }
            let resolved = EntityBanner.resolve(surface: surface, width: entry.input.width, avatar: entry.input.avatar)
            return !zip(Self.numbers(resolved), Self.numbers(entry.expected)).allSatisfy { abs($0 - $1) <= 0.00011 }
        }.map { "« \($0.name) »" }
        #expect(failures.isEmpty, "\(failures.count) cas divergent(s) : \(failures.joined(separator: ", "))")
    }

    @Test("chaque surface de la loi a son cas Swift, et le héros ne dépend pas de la largeur")
    func surfacesAreComplete() {
        #expect(EntityBannerSurface.allCases.map(\.rawValue) == ["ribbon", "strip", "link", "card", "hero"])
        #expect(EntityBanner.resolve(surface: .hero, width: 320).height == EntityBanner.resolve(surface: .hero, width: 1024).height)
    }
}
