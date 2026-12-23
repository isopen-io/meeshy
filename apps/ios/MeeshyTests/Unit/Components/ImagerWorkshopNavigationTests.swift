import XCTest
import UIKit
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// **L'atelier « Imager » refait** (#25966) — où l'on est dans le plateau, ce
/// qu'un export attend, ce qu'une œuvre montre avant d'être rendue, et la porte
/// d'ouverture.
@MainActor
final class ImagerWorkshopNavigationTests: XCTestCase {

    private static var mediaFacts: ImagerFacts {
        var facts = ImagerFacts()
        facts.visuals = 2
        facts.framable = 1
        return facts
    }

    // MARK: - Navigation

    func test_navigation_opensOnTheModels() {
        XCTAssertEqual(ImagerTrayNavigation().facet, .models)
    }

    func test_navigation_reopeningASection_returnsItsLastFacet() {
        var navigation = ImagerTrayNavigation()
        navigation.open(.framing)
        navigation.open(.style, facts: Self.mediaFacts)
        XCTAssertEqual(navigation.facet, .models)

        navigation.open(.media, facts: Self.mediaFacts)

        XCTAssertEqual(navigation.facet, .framing)
    }

    func test_navigation_aRememberedFacetNoLongerOffered_fallsBackToTheFirst() throws {
        var navigation = ImagerTrayNavigation()
        navigation.open(.framing)
        navigation.open(.style, facts: Self.mediaFacts)
        var facts = Self.mediaFacts
        facts.framable = 0

        navigation.open(.media, facts: facts)

        let media = try XCTUnwrap(ImagerSectionOffer.offered(for: facts).first { $0.section == .media })
        XCTAssertEqual(navigation.facet, media.facets.first)
    }

    func test_navigation_openingTheCurrentSection_keepsItsFacet() {
        var navigation = ImagerTrayNavigation()
        navigation.open(.palette)
        navigation.open(.style, facts: Self.mediaFacts)
        XCTAssertEqual(navigation.facet, .palette)
    }

    func test_navigation_settle_leavesAFacetTheCardNoLongerOffers() {
        var navigation = ImagerTrayNavigation()
        navigation.open(.framing)
        navigation.settle(facts: ImagerFacts())
        XCTAssertTrue(navigation.facet.isOffered(for: ImagerFacts()))
    }

    func test_navigation_aFacetDesignatesThePaintedPartItSets() {
        let painted: Set<MessageCardPartID> = [.quote, .reply, .media, .webLink]
        XCTAssertEqual(ImagerTrayNavigation.part(settledBy: .typeface, painted: painted, current: .quote), .quote)
        XCTAssertEqual(ImagerTrayNavigation.part(settledBy: .typeface, painted: painted, current: nil), .reply)
        XCTAssertEqual(ImagerTrayNavigation.part(settledBy: .linkForm, painted: painted, current: nil), .webLink)
        XCTAssertNil(ImagerTrayNavigation.part(settledBy: .header, painted: painted, current: .quote), "une partie absente ne se désigne pas")
    }

    // MARK: - Mots

    func test_everySectionFacetAndForm_hasItsWordInTheSevenLanguages() throws {
        let url = MyStoriesSourceCorpus.appRoot().appendingPathComponent("Meeshy/Localizable.xcstrings")
        let catalog = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        let strings = try XCTUnwrap(catalog["strings"] as? [String: Any])
        let keys = ImagerSection.allCases.map { "export.card.section.\($0.rawValue)" }
            + ImagerFacet.allCases.filter { $0 != .mediaPlace && $0 != .linkPlace }.map { "export.card.facet.\($0.rawValue)" }
            + ImagerLinkForm.allCases.map { "export.card.linkForm.\($0.rawValue)" }
            + ImagerLinkPlace.allCases.map { "export.card.linkPlace.\($0.rawValue)" }
            + ["export.card.facet.place", "export.card.part.quote", "export.card.part.text", "export.card.parts.last",
               "export.card.framing.zoom", "export.card.framing.recenter"]
        for key in keys {
            let entry = strings[key] as? [String: Any]
            let languages = (entry?["localizations"] as? [String: Any])?.keys.sorted()
            XCTAssertEqual(languages, ["ar", "de", "en", "es", "fr", "it", "pt-BR"], key)
        }
    }

    // MARK: - Lien

    func test_linkGate_holdsAnExport_onlyWhileAShownPreviewIsOnItsWay() {
        XCTAssertTrue(ImagerLinkGate.holds(form: .card, settled: false, waived: false))
        XCTAssertFalse(ImagerLinkGate.holds(form: .card, settled: true, waived: false))
        XCTAssertFalse(ImagerLinkGate.holds(form: .card, settled: false, waived: true), "deux secondes au plus")
        XCTAssertFalse(ImagerLinkGate.holds(form: .text, settled: false, waived: false), "le texte ne montre aucun aperçu")
        XCTAssertFalse(ImagerLinkGate.holds(form: nil, settled: false, waived: false))
        XCTAssertEqual(ImagerLinkGate.patience, .seconds(2))
    }

    func test_linkGlimpse_arrivingRepaintsTheCard() {
        let awaited = ImagerLinkGlimpse.awaited("https://meeshy.me")
        let arrived = ImagerLinkGlimpse(address: "https://meeshy.me", preview: ImagerLinkPreview(title: "Meeshy", description: nil),
                                        picture: nil, settled: true)
        XCTAssertNotEqual(awaited.key, arrived.key)
        XCTAssertFalse(awaited.settled)
        XCTAssertNil(arrived.media)
    }

    // MARK: - Œuvre composée

    private static func media(_ type: FeedMediaType, url: String?, thumbnail: String?) -> FeedMedia {
        FeedMedia(type: type, url: url, thumbnailUrl: thumbnail)
    }

    func test_leadPoster_isTheThumbnail_elseThePhotoItself() {
        XCTAssertEqual(MessageCardLead.poster(of: Self.media(.video, url: "v.mp4", thumbnail: "v.jpg")), "v.jpg")
        XCTAssertEqual(MessageCardLead.poster(of: Self.media(.image, url: "p.jpg", thumbnail: nil)), "p.jpg")
        XCTAssertNil(MessageCardLead.poster(of: Self.media(.video, url: "v.mp4", thumbnail: "")), "une vidéo sans vignette n'en a pas")
        XCTAssertNil(MessageCardLead.poster(of: nil))
    }

    func test_leadPlaceholder_carriesItsPoster() {
        XCTAssertEqual(MessageCardLead(id: "story:s", posterURL: "s.jpg") { nil }.placeholder.posterURL, "s.jpg")
    }

    private static func pixel(_ side: Int) throws -> CGImage {
        let size = CGSize(width: side, height: side)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return try XCTUnwrap(UIGraphicsImageRenderer(size: size, format: format).image { $0.fill(CGRect(origin: .zero, size: size)) }.cgImage)
    }

    func test_loadedPixels_replaceThoseAlreadyInMemory_andAGlanceIsNotALoad() throws {
        let item = MessageCardSubjectMedia(media: MessageCardMedia(id: "p", kind: .image), fileURL: "p.jpg")
        let glance = MessageCardPictures(["p": try Self.pixel(1)])
        let loaded = MessageCardLoadedMedia(pictures: MessageCardPictures(["p": try Self.pixel(3)]), sounds: [:])

        XCTAssertEqual(MessageCardLoadedMedia.empty.over(glance).pictures.images["p"]?.width, 1)
        XCTAssertEqual(loaded.over(glance).pictures.images["p"]?.width, 3)
        XCTAssertFalse(MessageCardLoadedMedia.empty.holds([item]))
        XCTAssertTrue(loaded.holds([item]))
    }

    // MARK: - Cadrage

    func test_framing_aTapFindsTheSmallestPartUnderTheFinger_neverAMediaNorTheBackground() {
        let regions = [
            MessageCardRegion(part: .background, x: 0, y: 0, width: 1000, height: 1000),
            MessageCardRegion(part: .media, x: 0, y: 0, width: 1000, height: 500),
            MessageCardRegion(part: .reply, x: 0, y: 500, width: 1000, height: 400),
            MessageCardRegion(part: .webLink, x: 100, y: 600, width: 200, height: 100)
        ]
        XCTAssertEqual(MessageCardCropRule.part(under: CGPoint(x: 15, y: 65), scale: 0.1, regions: regions), .webLink)
        XCTAssertEqual(MessageCardCropRule.part(under: CGPoint(x: 80, y: 80), scale: 0.1, regions: regions), .reply)
        XCTAssertNil(MessageCardCropRule.part(under: CGPoint(x: 50, y: 20), scale: 0.1, regions: regions))
        XCTAssertNil(MessageCardCropRule.part(under: .zero, scale: 0, regions: regions))
    }

    // MARK: - Lisibilité

    func test_inks_readOnTheirGlass_inLightAndDark() throws {
        func source(_ name: String) throws -> String {
            AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Export/\(name).swift"))
        }
        XCTAssertTrue(try source("MessageCardExportSheet+Output").contains(".meeshyGlassTone(.deep)"),
                      "« Partager » est écrit en blanc : jamais sur le verre clair du thème")
        XCTAssertTrue(try source("MessageCardExportTray").contains("style: .continuous), tone: .theme)"),
                      "le plateau écrit à l'encre du thème : son verre est celui du thème")
    }

    // MARK: - Ouverture

    func test_presenter_isReadyOnAControllerAtRest() {
        let root = UIViewController()
        guard case .ready(let top) = MessageCardExportPresenter.topMost(from: root) else {
            return XCTFail("aucune transition en cours : l'atelier s'ouvre tout de suite")
        }
        XCTAssertTrue(top === root)
    }

    func test_hush_silencesAtOnce_andGivesTheSoundBackOnce() {
        let interruption = PlaybackInterruption()
        var quieted = 0
        let hush = ImagerHush(interruption: interruption, quiet: { quieted += 1 })
        XCTAssertEqual(quieted, 1)
        XCTAssertTrue(interruption.isActive)

        hush.end()

        XCTAssertFalse(interruption.isActive)
    }
}
