import Foundation
import Testing
@testable import MeeshySDK

/// Rejeu iOS des fichiers COMMUNS de l'atelier « Imager » (#25964). Le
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
    private static let identityURL = root.appendingPathComponent("packages/shared/fixtures/imager/identity.vectors.json")
    private static let kindURL = root.appendingPathComponent("packages/shared/fixtures/imager/kind.vectors.json")
    private static let clipURL = root.appendingPathComponent("packages/shared/fixtures/imager/clip.vectors.json")

    // MARK: - Facettes

    private struct Facts: Decodable {
        let composes, publication, quote, header, names, moving, scrolls, link: Bool
        let visuals, withdrawn, framable, audio, languages: Int
        let mediaPlace, arrangement, linkForm: String

        func law() throws -> ImagerFacts {
            ImagerFacts(
                composes: composes, publication: publication, quote: quote, header: header, names: names,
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
            let image, backdropTaken, content: Bool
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
            #expect(ImagerLinkForm.offered(image: vector.image, backdropTaken: vector.backdropTaken, content: vector.content) == vector.offered, "\(vector._label)")
            #expect(vector.wanted.painted(image: vector.image, backdropTaken: vector.backdropTaken, content: vector.content) == vector.painted, "\(vector._label)")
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

    // MARK: - Auteurs

    private struct IdentityVectors: Decodable {
        struct Offer: Decodable {
            let _label: String
            let handle: String?
            let expected: [ImagerIdentity]
        }
        struct Name: Decodable {
            struct Painted: Decodable {
                let text: String
                let mask: ImagerNameMask?
            }
            let _label, name: String
            let handle: String?
            let identity: ImagerIdentity
            let painted: Painted?
            let reveals: Bool
        }
        struct Legacy: Decodable {
            let _label: String
            let showAuthors, anonymized, usePseudonyms: Bool
            let expected: ImagerIdentity
        }
        struct Particles: Decodable {
            struct Bound: Decodable {
                let width, height: Double
                let count: Int
            }
            let width, height: Double
            let count: Int
            let smallest, largest: Bound
        }
        let anonymousLabel: String
        let offered: [Offer]
        let names: [Name]
        let legacy: [Legacy]
        let particles: Particles
    }

    @Test func unAuteurSeNommeOuSeTait() throws {
        let vectors = try Self.load(IdentityVectors.self, Self.identityURL)
        #expect(!vectors.offered.isEmpty)
        #expect(!vectors.names.isEmpty)
        #expect(!vectors.legacy.isEmpty)
        for vector in vectors.offered {
            #expect(ImagerIdentity.offered(handle: vector.handle) == vector.expected, "\(vector._label)")
        }
        for vector in vectors.names {
            let painted = vector.identity.painted(name: vector.name, handle: vector.handle, anonymousLabel: vectors.anonymousLabel)
            #expect(painted == vector.painted.map { ImagerPaintedName(text: $0.text, mask: $0.mask) }, "\(vector._label)")
            #expect(vector.identity.reveals == vector.reveals, "\(vector._label)")
            if !vector.reveals { #expect(painted?.text.contains(vector.name) != true, "\(vector._label)") }
        }
        for vector in vectors.legacy {
            let identity = ImagerIdentity.legacy(showAuthors: vector.showAuthors, anonymized: vector.anonymized, usePseudonyms: vector.usePseudonyms)
            #expect(identity == vector.expected, "\(vector._label)")
        }
    }

    @Test func lesParticulesSeSementToujoursPareilDansLeurCadre() throws {
        let vector = try Self.load(IdentityVectors.self, Self.identityURL).particles
        let grains = ImagerGrain.scattered(width: vector.width, height: vector.height)
        #expect(grains.count == vector.count)
        #expect(grains == ImagerGrain.scattered(width: vector.width, height: vector.height))
        #expect(grains.allSatisfy { (0...vector.width).contains($0.x) && (0...vector.height).contains($0.y) })
        #expect(ImagerGrain.scattered(width: vector.smallest.width, height: vector.smallest.height).count == vector.smallest.count)
        #expect(ImagerGrain.scattered(width: vector.largest.width, height: vector.largest.height).count == vector.largest.count)
    }

    // MARK: - Type du contenu

    private struct KindVectors: Decodable {
        struct Kind: Decodable {
            let _label: String
            let support: String?
            let supportPainted, comment: Bool
            let expected: ImagerKind?
        }
        struct Badge: Decodable {
            struct Painted: Decodable {
                let kind: ImagerKind
                let icon, label: Bool
            }
            let _label: String
            let kind: ImagerKind?
            let badge: ImagerKindBadge
            let expected: Painted?
        }
        let kinds: [Kind]
        let badges: [Badge]
    }

    @Test func laPastilleDitLeTypeDeCeQuiSeLit() throws {
        let vectors = try Self.load(KindVectors.self, Self.kindURL)
        #expect(!vectors.kinds.isEmpty)
        #expect(!vectors.badges.isEmpty)
        for vector in vectors.kinds {
            #expect(ImagerKind.of(support: vector.support, supportPainted: vector.supportPainted, comment: vector.comment) == vector.expected, "\(vector._label)")
        }
        for vector in vectors.badges {
            let expected = vector.expected.map { ImagerPaintedKind(kind: $0.kind, icon: $0.icon, label: $0.label) }
            #expect(vector.badge.painted(vector.kind) == expected, "\(vector._label)")
        }
    }

    // MARK: - Extrait

    private struct ClipVectors: Decodable {
        struct Window: Decodable {
            let start, duration: Double
            var law: ImagerClipWindow { ImagerClipWindow(start: start, duration: duration) }
        }
        struct Lengths: Decodable {
            let _label, output: String
            let total: Double?
            let expected: [ImagerClipLength]
            let `default`: ImagerClipLength
        }
        struct Placed: Decodable {
            let _label, output: String
            let total: Double?
            let length: ImagerClipLength
            let start: Double
            let expected: Window
        }
        struct Trim: Decodable {
            let _label, output, handle: String
            let to, total: Double
            let window, expected: Window
        }
        let lengths: [Lengths]
        let windows: [Placed]
        let trims: [Trim]
    }

    @Test func lExtraitTientDansLeMedia() throws {
        let vectors = try Self.load(ClipVectors.self, Self.clipURL)
        #expect(!vectors.lengths.isEmpty)
        #expect(!vectors.windows.isEmpty)
        #expect(!vectors.trims.isEmpty)
        for vector in vectors.lengths {
            let law = ImagerClipLaw(isGIF: vector.output == "gif", total: vector.total)
            #expect(law.lengths == vector.expected, "\(vector._label)")
            #expect(law.defaultLength == vector.default, "\(vector._label)")
        }
        for vector in vectors.windows {
            let law = ImagerClipLaw(isGIF: vector.output == "gif", total: vector.total)
            #expect(law.window(length: vector.length, start: vector.start) == vector.expected.law, "\(vector._label)")
        }
        for vector in vectors.trims {
            let law = ImagerClipLaw(isGIF: vector.output == "gif", total: vector.total)
            let handle = try #require(ImagerClipHandle(rawValue: vector.handle), "\(vector._label)")
            #expect(law.trimmed(vector.window.law, handle: handle, to: vector.to) == vector.expected.law, "\(vector._label)")
        }
    }
}
