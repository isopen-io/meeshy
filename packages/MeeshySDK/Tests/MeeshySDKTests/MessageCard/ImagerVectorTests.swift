import Foundation
import Testing
@testable import MeeshySDK

/// Rejeu iOS des quatre fichiers COMMUNS de l'atelier « Imager » (#25964). Le
/// web et Android rejouent les mêmes : une loi qui bouge d'un côté rougit ici.
struct ImagerVectorTests {

    private static func load<T: Decodable>(_ type: T.Type, _ url: URL) throws -> T {
        try JSONDecoder().decode(type, from: Data(contentsOf: url))
    }

    private static let root: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<6 { url.deleteLastPathComponent() }
        return url
    }()

    private static let facetsURL = root.appendingPathComponent("packages/shared/fixtures/imager/facets.vectors.json")
    private static let partsURL = root.appendingPathComponent("packages/shared/fixtures/imager/parts.vectors.json")
    private static let linkURL = root.appendingPathComponent("packages/shared/fixtures/imager/link.vectors.json")
    private static let framingURL = root.appendingPathComponent("packages/shared/fixtures/imager/framing.vectors.json")

    // MARK: - Facettes

    private struct Facts: Decodable {
        let composes, quote, header, names, moving, scrolls, link: Bool
        let visuals, withdrawn, framable, audio, languages: Int
        let mediaPlace, arrangement, linkForm: String

        func law() throws -> ImagerFacts {
            ImagerFacts(
                composes: composes, quote: quote, header: header, names: names,
                visuals: visuals, withdrawn: withdrawn, framable: framable, audio: audio, languages: languages,
                moving: moving, scrolls: scrolls, link: link,
                mediaPlace: try #require(MessageCardMediaLayout(rawValue: mediaPlace)),
                arrangement: try #require(MessageCardMediaArrangement(rawValue: arrangement)),
                linkForm: try #require(ImagerLinkForm(rawValue: linkForm))
            )
        }
    }

    private struct FacetVectors: Decodable {
        struct Section: Decodable {
            let _label: String
            let facts: Facts
            let sections: [Offer]
        }
        struct Offer: Decodable, Equatable {
            let section: String
            let facets: [String]
        }
        struct Touch: Decodable {
            let _label: String
            let part: String
            let facts: Facts
            let facet: String
        }
        struct Settle: Decodable {
            let _label: String
            let current: String
            let facts: Facts
            let facet: String
        }
        let sections: [Section]
        let touches: [Touch]
        let settles: [Settle]
    }

    @Test func lesSectionsEtLeursFacettesSuiventLaCartePeinte() throws {
        let vectors = try Self.load(FacetVectors.self, Self.facetsURL).sections
        #expect(!vectors.isEmpty)
        for vector in vectors {
            let offered = ImagerSectionOffer.offered(for: try vector.facts.law())
                .map { FacetVectors.Offer(section: $0.section.rawValue, facets: $0.facets.map(\.rawValue)) }
            #expect(offered == vector.sections, "\(vector._label)")
        }
    }

    @Test func toucherUnePartieOuvreLaFacetteQuiLaRegle() throws {
        let vectors = try Self.load(FacetVectors.self, Self.facetsURL).touches
        #expect(!vectors.isEmpty)
        for vector in vectors {
            let part = try #require(ImagerTouch(rawValue: vector.part), "\(vector._label)")
            #expect(ImagerFacet.touched(part, facts: try vector.facts.law()).rawValue == vector.facet, "\(vector._label)")
        }
    }

    @Test func uneFacetteQuiNEstPlusOfferteCedeALaPremiereDeSaSection() throws {
        let vectors = try Self.load(FacetVectors.self, Self.facetsURL).settles
        #expect(!vectors.isEmpty)
        for vector in vectors {
            let current = try #require(ImagerFacet(rawValue: vector.current), "\(vector._label)")
            #expect(current.settled(for: try vector.facts.law()).rawValue == vector.facet, "\(vector._label)")
        }
    }

    // MARK: - Éléments

    private struct PartVectors: Decodable {
        struct Visibility: Decodable {
            let _label: String
            let present, hidden, visible, offered: [ImagerPart]
        }
        struct Toggle: Decodable {
            let _label: String
            let present, hidden, next: [ImagerPart]
            let part: ImagerPart
        }
        struct Pick: Decodable {
            struct State: Decodable {
                let excluded: [String]
                let featured: String?
            }
            let _label: String
            let ids, excluded: [String]
            let featured: String?
            let exclusive: Bool
            let tap: String
            let next: State
        }
        let visibility: [Visibility]
        let toggles: [Toggle]
        let picks: [Pick]
    }

    @Test func uneCarteGardeToujoursUnElementDeSonCorps() throws {
        let vectors = try Self.load(PartVectors.self, Self.partsURL).visibility
        #expect(!vectors.isEmpty)
        for vector in vectors {
            #expect(ImagerPart.visible(vector.present, hidden: Set(vector.hidden)) == vector.visible, "\(vector._label)")
            #expect(ImagerPart.offered(vector.present) == vector.offered, "\(vector._label)")
        }
    }

    @Test func masquerUnElementNEffaceJamaisLeDernier() throws {
        let vectors = try Self.load(PartVectors.self, Self.partsURL).toggles
        #expect(!vectors.isEmpty)
        for vector in vectors {
            #expect(ImagerPart.toggled(vector.part, present: vector.present, hidden: Set(vector.hidden)) == Set(vector.next), "\(vector._label)")
        }
    }

    @Test func toucherUneVignetteLaRetireLaRemetOuLaChoisit() throws {
        let vectors = try Self.load(PartVectors.self, Self.partsURL).picks
        #expect(!vectors.isEmpty)
        for vector in vectors {
            let pick = ImagerVisualPick(excluded: vector.excluded, featured: vector.featured)
            let next = pick.tapping(vector.tap, among: vector.ids, exclusive: vector.exclusive)
            #expect(next == ImagerVisualPick(excluded: vector.next.excluded, featured: vector.next.featured), "\(vector._label)")
        }
    }

    // MARK: - Lien

    private struct LinkVectors: Decodable {
        struct Detection: Decodable {
            struct Found: Decodable, Equatable {
                let url, host, address, words: String
            }
            let _label, text: String
            let expected: Found?
        }
        struct Form: Decodable {
            let _label: String
            let image, backdropTaken: Bool
            let wanted, painted: ImagerLinkForm
            let offered: [ImagerLinkForm]
        }
        struct Text: Decodable {
            let _label, text: String
            let form: ImagerLinkForm
            let textHidden, linkHidden: Bool
            let painted: String?
        }
        struct Face: Decodable {
            struct Preview: Decodable {
                let title, description: String?
            }
            struct Written: Decodable, Equatable {
                let title: String
                let detail: String?
                let host, monogram: String
            }
            let _label, url: String
            let preview: Preview?
            let expected: Written
        }
        let detections: [Detection]
        let forms: [Form]
        let texts: [Text]
        let faces: [Face]
    }

    @Test func lePremierLienDUnTexteSeDetecteEtQuitteLeTexte() throws {
        let vectors = try Self.load(LinkVectors.self, Self.linkURL).detections
        #expect(!vectors.isEmpty)
        for vector in vectors {
            let found = ImagerLink(in: vector.text)
                .map { LinkVectors.Detection.Found(url: $0.url, host: $0.host, address: $0.address, words: $0.words) }
            #expect(found == vector.expected, "\(vector._label)")
        }
    }

    @Test func laBanniereEtLeFondDemandentUneImageDApercu() throws {
        let vectors = try Self.load(LinkVectors.self, Self.linkURL).forms
        #expect(!vectors.isEmpty)
        for vector in vectors {
            #expect(ImagerLinkForm.offered(image: vector.image, backdropTaken: vector.backdropTaken) == vector.offered, "\(vector._label)")
            #expect(vector.wanted.painted(image: vector.image, backdropTaken: vector.backdropTaken) == vector.painted, "\(vector._label)")
        }
    }

    @Test func leTextePeintDependDeLaFormeEtDesElementsMasques() throws {
        let vectors = try Self.load(LinkVectors.self, Self.linkURL).texts
        #expect(!vectors.isEmpty)
        for vector in vectors {
            let painted = ImagerLink.paintedText(vector.text, form: vector.form, textHidden: vector.textHidden, linkHidden: vector.linkHidden)
            #expect(painted == vector.painted, "\(vector._label)")
        }
    }

    @Test func leLienEcritSonTitreSinonSonHoteSansSeRepeter() throws {
        let vectors = try Self.load(LinkVectors.self, Self.linkURL).faces
        #expect(!vectors.isEmpty)
        for vector in vectors {
            let link = try #require(ImagerLink(in: vector.url), "\(vector._label)")
            let face = link.face(vector.preview.map { ImagerLinkPreview(title: $0.title, description: $0.description) })
            let written = LinkVectors.Face.Written(title: face.title, detail: face.detail, host: face.host, monogram: face.monogram)
            #expect(written == vector.expected, "\(vector._label)")
        }
    }

    // MARK: - Cadrage

    private struct FramingVectors: Decodable {
        struct Framing: Decodable {
            let zoom, focusX, focusY: Double
            var law: MessageCardFraming { MessageCardFraming(zoom: zoom, focusX: focusX, focusY: focusY) }
        }
        struct Pixels: Decodable {
            let width, height: Double
        }
        struct Frame: Decodable {
            let x, y, width, height: Double
            var law: MessageCardFrame { MessageCardFrame(x: x, y: y, width: width, height: height) }
        }
        struct Drawn: Decodable {
            let _label: String
            let framing: Framing
            let pixels: Pixels
            let frame, expected: Frame
        }
        struct Pan: Decodable {
            let _label: String
            let framing, expected: Framing
            let dx, dy: Double
            let pixels: Pixels
            let frame: Frame
            let hitEdge: Bool
        }
        struct Zoom: Decodable {
            let _label: String
            let framing, expected: Framing
            let factor, anchorX, anchorY: Double
            let pixels: Pixels
            let frame: Frame
            let hitEdge: Bool
        }
        let tolerance: Double
        let drawn: [Drawn]
        let pans: [Pan]
        let zooms: [Zoom]
    }

    private static func near(_ pairs: [(Double, Double)], _ tolerance: Double) -> Bool {
        pairs.allSatisfy { abs($0.0 - $0.1) <= tolerance }
    }

    private static func near(_ framing: MessageCardFraming, _ expected: FramingVectors.Framing, _ tolerance: Double) -> Bool {
        near([(framing.zoom, expected.zoom), (framing.focusX, expected.focusX), (framing.focusY, expected.focusY)], tolerance)
    }

    @Test func unVisuelCadreCouvreToujoursSonCadre() throws {
        let vectors = try Self.load(FramingVectors.self, Self.framingURL)
        #expect(!vectors.drawn.isEmpty)
        for vector in vectors.drawn {
            let drawn = vector.framing.law.drawn(pixelWidth: vector.pixels.width, pixelHeight: vector.pixels.height, in: vector.frame.law)
            let expected = vector.expected
            #expect(Self.near([(drawn.x, expected.x), (drawn.y, expected.y), (drawn.width, expected.width), (drawn.height, expected.height)],
                              vectors.tolerance), "\(vector._label)")
        }
    }

    @Test func glisserEtPincerButentSurLesBords() throws {
        let vectors = try Self.load(FramingVectors.self, Self.framingURL)
        #expect(!vectors.pans.isEmpty)
        #expect(!vectors.zooms.isEmpty)
        for vector in vectors.pans {
            let move = vector.framing.law.panned(dx: vector.dx, dy: vector.dy, pixelWidth: vector.pixels.width,
                                                 pixelHeight: vector.pixels.height, in: vector.frame.law)
            #expect(Self.near(move.framing, vector.expected, vectors.tolerance), "\(vector._label)")
            #expect(move.hitEdge == vector.hitEdge, "\(vector._label)")
        }
        for vector in vectors.zooms {
            let move = vector.framing.law.zoomed(by: vector.factor, anchorX: vector.anchorX, anchorY: vector.anchorY,
                                                 pixelWidth: vector.pixels.width, pixelHeight: vector.pixels.height, in: vector.frame.law)
            #expect(Self.near(move.framing, vector.expected, vectors.tolerance), "\(vector._label)")
            #expect(move.hitEdge == vector.hitEdge, "\(vector._label)")
        }
    }
}
