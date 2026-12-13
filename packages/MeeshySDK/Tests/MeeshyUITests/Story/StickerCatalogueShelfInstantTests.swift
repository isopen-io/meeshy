import SwiftUI
import XCTest
@testable import MeeshySDK
@testable import MeeshyUI

/// La case d'un Instant du catalogue reçoit ce qui PARTIRA (#23591) : la saisie figée, ou l'heure en direct.
@MainActor
final class StickerCatalogueShelfInstantTests: XCTestCase {

    private static let flipJSON = """
    {"v":1,"box":240,"fonts":{"quicksand-700":{"file":"fonts/quicksand.ttf","weight":700}},"items":{"instants.flip":\
    {"src":"00000000","freeze":[],"lines":[\
    {"slot":"ligne.1","datum":"heure","text":"12","part":{"separator":":","index":0},"up":false,"font":"quicksand-700",\
    "size":15,"x":120,"y":60,"w":50,"ls":0,"m":[1,0,0,1,0,0],"layers":[{"fill":"#1c1941","stroke":null,"sw":0,"opacity":1}],"pd":"0"},\
    {"slot":"ligne.1","datum":"heure","text":"00","part":{"separator":":","index":1},"up":false,"font":"quicksand-700",\
    "size":15,"x":160,"y":60,"w":50,"ls":0,"m":[1,0,0,1,0,0],"layers":[{"fill":"#1c1941","stroke":null,"sw":0,"opacity":1}],"pd":"0"}]}}}
    """

    private static let entry = StickerCatalogueEntry(id: "instants.flip", pack: "meeshy-instants", title: "Flip",
                                                     mood: "quotidien", category: "c", render: .svg)

    private final class Seen {
        var cells: [StickerCatalogueInstantCell] = []
    }

    private func makeSUT(instantCell: Bool = true) throws -> (shelf: StickerCatalogueShelf, seen: Seen, flip: StickerCatalogueInstant) {
        let index = try XCTUnwrap(StickerCatalogueInstantIndex(data: Data(Self.flipJSON.utf8)))
        let flip = try XCTUnwrap(index.instant(forTemplateId: Self.entry.templateId))
        let seen = Seen()
        let shelf = StickerCatalogueShelf(
            entries: [Self.entry], moodOrder: [], moodTitle: { $0 }, search: { _ in [] },
            cell: { _, _ in AnyView(EmptyView()) },
            instants: [Self.entry.templateId: flip],
            instantCell: instantCell ? { cell in seen.cells.append(cell); return AnyView(EmptyView()) } : nil)
        return (shelf, seen, flip)
    }

    func test_item_anEntryThatWrites_isAnInstant_onlyWhenTheHostCanWriteIt() throws {
        let (shelf, _, _) = try makeSUT()
        let (bare, _, _) = try makeSUT(instantCell: false)

        XCTAssertEqual(shelf.item(Self.entry).kind, .instant)
        XCTAssertNotNil(shelf.item(Self.entry).offeredLive, "l'heure d'un dessin peut partir en direct")
        XCTAssertEqual(bare.item(Self.entry).id, StickerShelfItem.catalogue(Self.entry).id)
        XCTAssertEqual(bare.item(Self.entry).kind, Self.entry.stickerKind)
    }

    func test_staticItem_isTheSameInstant_whetherTheShelfOrTheComposerAsks() throws {
        let (shelf, _, flip) = try makeSUT()
        let instants = [Self.entry.templateId: flip]

        XCTAssertEqual(StickerCatalogueShelf.item(Self.entry, instants: instants).id, shelf.item(Self.entry).id)
        XCTAssertEqual(StickerCatalogueShelf.item(Self.entry, instants: instants).kind, .instant)
        XCTAssertEqual(StickerCatalogueShelf.item(Self.entry, instants: [:]).id, StickerShelfItem.catalogue(Self.entry).id)
    }

    func test_view_frozen_sendsWhatWasTyped_inTheFirstSlotOfItsDatum() throws {
        let (shelf, seen, flip) = try makeSUT()

        XCTAssertNotNil(shelf.view(of: .catalogueInstant(Self.entry, flip), side: 80, typed: [.heure: "07:45"]))

        XCTAssertEqual(seen.cells.first?.slots, ["ligne.1": "07:45"])
        XCTAssertNil(seen.cells.first?.live)
        XCTAssertEqual(seen.cells.first?.side, 80)
    }

    func test_view_live_writesTheHourOfNow_andTheMarkerAndZoneOfTheSender() throws {
        let (shelf, seen, flip) = try makeSUT()
        let zone = try XCTUnwrap(TimeZone(identifier: "Europe/Paris"))
        let now = Date(timeIntervalSince1970: 1_765_000_000)

        _ = shelf.view(of: .live(.catalogueInstant(Self.entry, flip)), side: 80, typed: [.heure: "07:45"],
                       now: now, timeZone: zone)

        let cell = try XCTUnwrap(seen.cells.first)
        XCTAssertEqual(cell.live, StickerLive(datum: .heure, timeZoneID: "Europe/Paris"))
        XCTAssertEqual(cell.slots[StickerLive.slot], "heure")
        XCTAssertEqual(cell.slots[StickerLive.timeZoneSlot], "Europe/Paris")
        XCTAssertEqual(cell.slots["ligne.1"], StickerVivantTick.text(at: now, timeZoneID: "Europe/Paris"),
                       "en direct, l'heure de l'instant remplace la saisie")
    }

    func test_view_anItemOfAnotherSource_isNotTheCatalogues() throws {
        let (shelf, seen, _) = try makeSUT()

        XCTAssertNil(shelf.view(of: .vivant(.horloge), side: 80, typed: [:]))
        XCTAssertTrue(seen.cells.isEmpty)
    }
}
