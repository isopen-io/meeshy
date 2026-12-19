import Foundation
import Testing
@testable import MeeshySDK

/// La densité par type servie par `GET /posts/nearby/density` (#21324, passerelle #21321) : une cellule au seuil porte
/// `byType`, une cellule masquée ou une passerelle d'avant ne le porte pas, et rien de tout cela ne vide la carte.
@Suite("Densité par type")
struct NearbyDensityByTypeTests {

    private func decode(_ json: String) throws -> [NearbyDensityCell] {
        try JSONDecoder().decode([NearbyDensityCell].self, from: Data(json.utf8))
    }

    @Test("une cellule au seuil rend son compte par type")
    func typedCell() throws {
        let cell = try #require(try decode("""
        [{"cellLat":48.9,"cellLng":2.3,"count":12,"byType":{"POST":7,"REEL":3,"STORY":2}}]
        """).first)

        #expect(cell.byType == NearbyDensityByType(post: 7, reel: 3, story: 2))
        #expect(cell.unified.counts == [.post: 7, .reel: 3, .story: 2])
        #expect(cell.unified.total == 12)
        #expect(cell.unified.latitude == 48.9)
        #expect(cell.unified.longitude == 2.3)
    }

    @Test("une cellule masquée n'a ni type ni compte par type")
    func maskedCell() throws {
        let cell = try #require(try decode(#"[{"cellLat":48.9,"cellLng":2.3,"count":1}]"#).first)

        #expect(cell.byType == nil)
        #expect(cell.unified.counts == nil)
        #expect(cell.unified.total == 1)
    }

    @Test("un type absent de byType vaut zéro")
    func partialTypes() throws {
        let cell = try #require(try decode(#"[{"cellLat":1,"cellLng":2,"count":4,"byType":{"REEL":4}}]"#).first)

        #expect(cell.unified.counts == [.post: 0, .reel: 4, .story: 0])
    }

    @Test("un byType illisible masque la cellule sans vider la carte")
    func unreadableTypes() throws {
        let cells = try decode("""
        [{"cellLat":1,"cellLng":2,"count":4,"byType":"beaucoup"},
         {"cellLat":3,"cellLng":4,"count":5,"byType":{"POST":5}}]
        """)

        #expect(cells.count == 2)
        #expect(cells[0].unified.counts == nil)
        #expect(cells[1].unified.counts?[.post] == 5)
    }

    @Test("l'ancienne forme construite à la main tient toujours")
    func legacyInit() {
        let cell = NearbyDensityCell(cellLat: 48.9, cellLng: 2.3, count: 12)

        #expect(cell.byType == nil)
        #expect(cell.count == 12)
    }
}
