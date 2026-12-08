import XCTest
import SwiftUI
@testable import Meeshy

/// Écran P1 de `panneau-d-ajout-vue-finale.md` (#22446) : Récents liste ce qui
/// se partage, en sections rangées selon l'usage, la tuile « Tout » de chaque
/// section ouvrant l'onglet qui porte le type entier.
final class ComposerRecentsSectionsTests: XCTestCase {

    private func defaults() -> UserDefaults {
        let name = "ComposerRecentsSectionsTests.\(UUID().uuidString)"
        let suite = UserDefaults(suiteName: name)!
        suite.removePersistentDomain(forName: name)
        return suite
    }


    func test_ordered_withoutUsage_keepsThePlancheOrder() {
        XCTAssertEqual(ComposerRecentsSector.ordered([.stickers, .contacts, .images], usage: [:]),
                       [.images, .contacts, .stickers])
    }

    func test_ordered_mostUsedSectorComesFirst() {
        XCTAssertEqual(ComposerRecentsSector.ordered([.images, .contacts, .stickers], usage: [.stickers: 5, .contacts: 2]),
                       [.stickers, .contacts, .images])
    }

    func test_ordered_tieKeepsThePlancheOrder() {
        XCTAssertEqual(ComposerRecentsSector.ordered([.stickers, .images], usage: [.stickers: 3, .images: 3]),
                       [.images, .stickers])
    }

    func test_typeTab_eachSectorOpensTheTabThatHoldsItsWholeType() {
        XCTAssertEqual(ComposerRecentsSector.images.typeTab, .gallery)
        XCTAssertEqual(ComposerRecentsSector.stickers.typeTab, .stickers)
        XCTAssertEqual(ComposerRecentsSector.contacts.typeTab, .contact)
    }

    func test_usage_record_countsEachSectorAndPersists() {
        let store = defaults()
        ComposerRecentsUsage(owner: "a", defaults: store).record(.stickers)
        ComposerRecentsUsage(owner: "a", defaults: store).record(.stickers)
        ComposerRecentsUsage(owner: "a", defaults: store).record(.images)
        XCTAssertEqual(ComposerRecentsUsage(owner: "a", defaults: store).counts, [.stickers: 2, .images: 1])
    }

    func test_usage_record_pastTheCeiling_halvesEveryCount() {
        let store = defaults()
        let usage = ComposerRecentsUsage(owner: "a", defaults: store)
        (0..<20).forEach { _ in usage.record(.images) }
        (0..<ComposerRecentsUsage.decayCeiling - 20).forEach { _ in usage.record(.stickers) }
        usage.record(.stickers)
        XCTAssertEqual(usage.counts, [.images: 10, .stickers: 20])
    }

    func test_recentContacts_record_keepsTheLatestFirstWithoutDuplicateAndCapped() {
        let store = defaults()
        let usage = ComposerRecentsUsage(owner: "a", defaults: store)
        (0..<ComposerRecentsUsage.contactCap + 3).forEach { usage.record(contactId: "c\($0)") }
        usage.record(contactId: "c5")
        let ids = ComposerRecentsUsage(owner: "a", defaults: store).contactIds
        XCTAssertEqual(ids.first, "c5")
        XCTAssertEqual(ids.count, ComposerRecentsUsage.contactCap)
        XCTAssertEqual(Set(ids).count, ids.count)
    }

    /// Minimisation du carnet (#9225 / #9230) : seul l'identifiant du carnet
    /// est écrit, jamais le nom, le numéro ni l'adresse de la fiche.
    func test_recentContacts_record_persistsNoNameNumberOrEmail() {
        let store = defaults()
        let row = ComposerContactRow(id: "CN-1", name: "Inès Okafor", detail: "+33 6 12 34 56 78")
        ComposerRecentsUsage(owner: "a", defaults: store).record(contactId: row.id)
        let written = "\(store.dictionaryRepresentation().filter { $0.key.hasPrefix("composer.recents.") })"
        XCTAssertTrue(written.contains("CN-1"))
        XCTAssertFalse(written.contains("Inès"))
        XCTAssertFalse(written.contains("Okafor"))
        XCTAssertFalse(written.contains("12 34"))
        XCTAssertFalse(written.contains("@"))
    }

    func test_recentContacts_anotherAccount_seesNothing() {
        let store = defaults()
        ComposerRecentsUsage(owner: "a", defaults: store).record(contactId: "CN-1")
        XCTAssertEqual(ComposerRecentsUsage(owner: "b", defaults: store).contactIds, [])
        XCTAssertEqual(ComposerRecentsUsage(owner: "b", defaults: store).counts, [:])
    }

    func test_purgeAll_removesTheRecentsOfEveryAccountAndKeepsTheRest() {
        let store = defaults()
        ComposerRecentsUsage(owner: "a", defaults: store).record(contactId: "CN-1")
        ComposerRecentsUsage(owner: "b", defaults: store).record(.stickers)
        store.set(true, forKey: "unrelated")
        ComposerRecentsUsage.purgeAll(in: store)
        XCTAssertEqual(ComposerRecentsUsage(owner: "a", defaults: store).contactIds, [])
        XCTAssertEqual(ComposerRecentsUsage(owner: "b", defaults: store).counts, [:])
        XCTAssertTrue(store.bool(forKey: "unrelated"))
    }

    func test_forget_removesOnlyTheGoneContacts() {
        let store = defaults()
        let usage = ComposerRecentsUsage(owner: "a", defaults: store)
        ["c1", "c2", "c3"].forEach(usage.record(contactId:))
        usage.forget(contactIds: ["c2"])
        XCTAssertEqual(usage.contactIds, ["c3", "c1"])
    }

    /// Une fiche que le carnet ne rend plus : rien ne part, elle quitte les récents.
    @MainActor
    func test_join_contactNoLongerInTheAddressBook_isGoneAndForgotten() async {
        let usage = ComposerRecentsUsage(owner: "a", defaults: defaults())
        usage.record(contactId: "absent-\(UUID().uuidString)")
        let row = ComposerContactRow(id: usage.contactIds[0], name: "Absent", detail: nil)
        var joined = 0
        let outcome = await ComposerRecentContact.join(row, with: { _ in joined += 1 }, usage: usage)
        XCTAssertEqual(outcome, .gone)
        XCTAssertEqual(joined, 0)
        XCTAssertEqual(usage.contactIds, [])
    }

    func test_snapshot_withoutAddressBookAccess_keepsNoContact() {
        let usage = ComposerRecentsUsage(owner: "a", defaults: defaults())
        usage.record(contactId: "c1")
        XCTAssertEqual(ComposerRecentsSnapshot(reading: usage, contactsGranted: false).contactIds, [])
        XCTAssertEqual(ComposerRecentsSnapshot(reading: usage, contactsGranted: true).contactIds, ["c1"])
    }

    // MARK: - Ce que la barre sert de Récents

    @MainActor
    private func offer(contact: Bool = true, sticker: Bool = true) -> ComposerAttachmentOffer {
        ComposerAttachmentOffer(photoLibrary: true, recentMediaStrip: true, file: true, sources: true,
                                contact: contact, poll: true, location: true, emoji: true, sticker: sticker)
    }

    @MainActor
    private func pages() -> ComposerDrawerInlinePages {
        ComposerDrawerInlinePages(page: { _ in nil }, onContact: { _ in })
    }

    @MainActor
    private func sources() -> ComposerRecentsSources {
        ComposerRecentsSources(media: RecentMediaStripModel(authorizationStatus: { .denied }), plain: { _ in },
                               stickers: StickerSheetDestination(diesCut: false) { _ in })
    }

    @MainActor
    private func bar(pages: ComposerDrawerInlinePages?, offer: ComposerAttachmentOffer,
                     snapshot: ComposerRecentsSnapshot = ComposerRecentsSnapshot(contactsGranted: true)) -> ComposerRecentsWiring? {
        ComposerRecentsWiring.bar(pages: pages, offer: offer, selection: .constant(ComposerDrawerSelection(recents: snapshot)),
                                  sources: sources())
    }

    /// Commentaires, story, réponse à un média : aucun hôte sans pages en ligne n'a Récents en sections.
    @MainActor
    func test_bar_hostWithoutInlinePages_keepsTheGrid() {
        XCTAssertNil(bar(pages: nil, offer: offer()))
    }

    @MainActor
    func test_bar_conversation_servesImagesContactsAndStickers() {
        XCTAssertEqual(bar(pages: pages(), offer: offer())?.sectors, [.images, .contacts, .stickers])
    }

    /// Un invité, ou un hôte sans contact : pas de section Contacts.
    @MainActor
    func test_bar_hostWithoutContact_hasNoContactsSection() {
        XCTAssertEqual(bar(pages: pages(), offer: offer(contact: false))?.sectors, [.images, .stickers])
    }

    @MainActor
    func test_bar_withoutAddressBookAccess_hasNoContactsSection() {
        XCTAssertEqual(bar(pages: pages(), offer: offer(), snapshot: ComposerRecentsSnapshot(contactsGranted: false))?.sectors,
                       [.images, .stickers])
    }

    @MainActor
    func test_bar_hostWithoutSticker_hasNoStickersSection() {
        XCTAssertEqual(bar(pages: pages(), offer: offer(sticker: false))?.sectors, [.images, .contacts])
    }

    /// L'ordre est celui de l'ouverture : un ajout pendant qu'on choisit ne
    /// réordonne pas la page sous le doigt.
    @MainActor
    func test_bar_orderIsTheOneReadAtOpening_notTheLiveUsage() {
        let usage = ComposerRecentsUsage(owner: "a", defaults: defaults())
        let snapshot = ComposerRecentsSnapshot(reading: usage, contactsGranted: true)
        usage.record(.stickers)
        XCTAssertEqual(bar(pages: pages(), offer: offer(), snapshot: snapshot)?.sectors, [.images, .contacts, .stickers])
        XCTAssertEqual(bar(pages: pages(), offer: offer(), snapshot: ComposerRecentsSnapshot(reading: usage, contactsGranted: true))?.sectors,
                       [.stickers, .images, .contacts])
    }

    /// Le sticker de la barre ouvre Stickers sans relire l'ordre de Récents.
    @MainActor
    func test_drawerSelection_stickers_keepsWhatRecentsReadAtOpening() {
        var current = ComposerDrawerSelection()
        current.recents = ComposerRecentsSnapshot(usage: [.stickers: 3])
        let opened = ComposerDrawerSelection.stickers(keeping: current)
        XCTAssertEqual(opened.tab, .stickers)
        XCTAssertEqual(opened.recents.usage, [.stickers: 3])
    }

    // MARK: - Récents et la Galerie ne partagent pas leur filtre

    /// Choisir « Vidéos » sur la Galerie ne change pas la section Images de Récents.
    @MainActor
    func test_holder_galleryChoosesVideos_recentsHeadStaysUnfiltered() {
        let holder = RecentMediaStripModelHolder { RecentMediaStripModel(authorizationStatus: { .denied }) }
        holder.model.load(filter: .videos)
        XCTAssertFalse(holder.head === holder.model)
        XCTAssertEqual(holder.model.scope, .filter(.videos))
        XCTAssertEqual(holder.head.scope, .filter(.all))
    }

    /// Récents n'observe la photothèque que tant qu'il est à l'écran.
    func test_recentsPage_suspendsItsHeadWhenItLeaves() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Components/ComposerRecentsPage.swift")
        let code = AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
        XCTAssertTrue(code.contains(".onDisappear { sources.media?.suspend() }"))
        XCTAssertFalse(code.contains("ComposerRecentsUsage()"), "Les récents s'écrivent au compte connecté.")
    }

    /// Récents en sections : ses puces sont « Tout » puis les secteurs servis,
    /// et la grille des médias, avec ses quatre puces, passe sur la Galerie.
    @MainActor
    func test_filters_withSectors_recentsGetSectorChipsAndGalleryTheMediaChips() {
        var chosen: ComposerRecentsSector??
        var wiring = ComposerAddPanelWiring.scene(pose: { _ in }, open: { _ in }, recent: { _ in })
        wiring.onMediaFilter = { _ in }
        wiring.recents = ComposerRecentsWiring(sectors: [.images, .stickers], focus: .stickers) { chosen = $0 }
        let filters = ComposerAddPanelView<EmptyView, EmptyView>.filters(tabs: [.recents, .gallery], wiring: wiring, stickers: nil)
        XCTAssertEqual(filters[.recents]?.chips.map(\.id), ["all", "images", "stickers"])
        XCTAssertEqual(filters[.recents]?.selection, ["stickers"])
        XCTAssertEqual(filters[.gallery]?.chips.map(\.id), ["all", "favorites", "videos", "images"])
        filters[.recents]?.onChange(["all"], "all")
        XCTAssertEqual(chosen, .some(nil))
        filters[.recents]?.onChange(["images"], "images")
        XCTAssertEqual(chosen, .some(.images))
    }

    /// Sans sections (la feuille d'une scène), Récents reste la grille des médias.
    @MainActor
    func test_filters_withoutSectors_recentsKeepTheMediaChips() {
        var wiring = ComposerAddPanelWiring.scene(pose: { _ in }, open: { _ in }, recent: { _ in })
        wiring.onMediaFilter = { _ in }
        let filters = ComposerAddPanelView<EmptyView, EmptyView>.filters(tabs: [.recents, .gallery], wiring: wiring, stickers: nil)
        XCTAssertEqual(filters[.recents]?.chips.map(\.id), ["all", "favorites", "videos", "images"])
        XCTAssertNil(filters[.gallery])
    }

    /// La Galerie montre la grille en ligne seulement quand Récents est en sections.
    @MainActor
    func test_galleryIsGrid_onlyWhenRecentsAreSectionedAndTheGridIsWired() {
        var wiring = ComposerAddPanelWiring.scene(pose: { _ in }, open: { _ in }, recent: { _ in })
        XCTAssertFalse(wiring.galleryIsGrid)
        wiring.recents = ComposerRecentsWiring(sectors: [.images], focus: nil) { _ in }
        XCTAssertTrue(wiring.galleryIsGrid)
        wiring.recents = ComposerRecentsWiring(sectors: [.stickers], focus: nil) { _ in }
        XCTAssertFalse(wiring.galleryIsGrid)
    }
}
