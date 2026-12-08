import XCTest
import SwiftUI
import MeeshySDK
@testable import Meeshy

/// **L'onglet Fichiers du panneau d'ajout** (#22447, écran P3) : les fichiers déjà passés par Meeshy, filtrés par
/// type (Récents · PDF · Sons · Documents · Archives), chacun avec sa pastille, son sens (envoyé / reçu de) et la
/// poignée de défilement par mois ; « Parcourir… » est une puce qui ouvre l'app Fichiers.
final class ComposerFilesShelfTests: XCTestCase {

    private static let me = "6a9e11d7c2b84f0193ac55e1"

    private static func file(_ id: String, name: String, mime: String, kind: ConversationMediaKind = .document,
                             sender: String = "6a9e11d7c2b84f0193ac55e2", senderName: String? = "Léa",
                             at date: Date = Date(timeIntervalSince1970: 1_796_000_000)) -> ShareableFileAttachment {
        ShareableFileAttachment(attachmentId: id, conversationId: "conv", senderId: sender, senderName: senderName,
                                name: name, mimeType: mime, fileUrl: "https://gate.test/\(id)", fileSize: 1_000,
                                kind: kind, passedAt: date)
    }

    private static let contrat = file("1", name: "Contrat.pdf", mime: "application/pdf")
    private static let interview = file("2", name: "Interview.m4a", mime: "audio/mp4", kind: .audio)
    private static let compteRendu = file("3", name: "Compte-rendu.docx",
                                          mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
    private static let photos = file("4", name: "Photos-mariage.zip", mime: "application/zip")
    private static let all = [contrat, interview, compteRendu, photos]

    func test_shown_recents_keepsEveryFileInOrder() {
        XCTAssertEqual(ComposerFilesShelf.shown(Self.all, filter: .recents).map(\.attachmentId), ["1", "2", "3", "4"])
    }

    func test_shown_eachTypeFilter_keepsOnlyItsFiles() {
        XCTAssertEqual(ComposerFilesShelf.shown(Self.all, filter: .pdf).map(\.attachmentId), ["1"])
        XCTAssertEqual(ComposerFilesShelf.shown(Self.all, filter: .sounds).map(\.attachmentId), ["2"])
        XCTAssertEqual(ComposerFilesShelf.shown(Self.all, filter: .documents).map(\.attachmentId), ["3"])
        XCTAssertEqual(ComposerFilesShelf.shown(Self.all, filter: .archives).map(\.attachmentId), ["4"])
    }

    /// Les puces de la planche : Récents, chaque type, puis « Parcourir… », qui ouvre l'app Fichiers sans changer
    /// le filtre ; une puce de type choisit son filtre.
    @MainActor
    func test_fileFilters_typesThenBrowse_browseOpensFiles_typeChoosesItsFilter() {
        var chosen: ComposerFilesFilter?
        var browsed = 0
        let wiring = ComposerFilesWiring(filter: .recents, onFilter: { chosen = $0 },
                                         model: ComposerRecentFilesModel { [] }, attach: { _ in }, me: Self.me)

        let filters = ComposerAddPanelView<EmptyView, EmptyView>.fileFilters(wiring) { browsed += 1 }

        XCTAssertEqual(filters.chips.map(\.id), ["recents", "pdf", "sounds", "documents", "archives", ComposerFilesFilter.browseChipId])
        XCTAssertEqual(filters.selection, ["recents"])
        filters.onChange([], ComposerFilesFilter.browseChipId)
        XCTAssertEqual(browsed, 1)
        XCTAssertNil(chosen)
        filters.onChange([], "pdf")
        XCTAssertEqual(chosen, .pdf)
    }

    /// Sans `onIngest`, ou quand la graine n'offre pas les fichiers, l'onglet garde sa porte.
    @MainActor
    func test_bar_withoutIngestOrFileOffer_servesNoInlineFiles() {
        var selection = ComposerDrawerSelection()
        let binding = Binding(get: { selection }, set: { selection = $0 })
        let model = ComposerRecentFilesModel { [] }
        let all = ComposerAttachmentOffer(photoLibrary: true, recentMediaStrip: true, file: true, sources: true,
                                          contact: true, poll: true, location: true, emoji: true, sticker: true)
        let noFile = ComposerAttachmentOffer(photoLibrary: true, recentMediaStrip: true, file: false, sources: true,
                                             contact: true, poll: true, location: true, emoji: true, sticker: true)

        XCTAssertNil(ComposerFilesWiring.bar(offer: all, model: model, selection: binding, onIngest: nil, onInteraction: nil))
        XCTAssertNil(ComposerFilesWiring.bar(offer: noFile, model: model, selection: binding, onIngest: { _ in }, onInteraction: nil))
        let served = ComposerFilesWiring.bar(offer: all, model: model, selection: binding, onIngest: { _ in }, onInteraction: nil)
        served?.onFilter(.sounds)
        XCTAssertEqual(selection.filesFilter, .sounds)
    }

    func test_badge_isTheExtension_shortAndUppercased() {
        XCTAssertEqual(ComposerFilesShelf.badge(for: Self.contrat), "PDF")
        XCTAssertEqual(ComposerFilesShelf.badge(for: Self.interview), "M4A")
        XCTAssertEqual(ComposerFilesShelf.badge(for: Self.compteRendu), "DOCX")
        XCTAssertEqual(ComposerFilesShelf.badge(for: Self.file("5", name: "sans-extension", mime: "application/octet-stream")), "DOC")
        XCTAssertEqual(ComposerFilesShelf.badge(for: Self.file("6", name: "piste", mime: "audio/mpeg", kind: .audio)), "SON")
    }

    func test_direction_sentByMe_orReceivedFromItsSender() {
        XCTAssertEqual(ComposerFilesShelf.direction(of: Self.file("7", name: "a.pdf", mime: "application/pdf", sender: Self.me),
                                                    me: Self.me), .sent)
        XCTAssertEqual(ComposerFilesShelf.direction(of: Self.contrat, me: Self.me), .received(from: "Léa"))
        XCTAssertEqual(ComposerFilesShelf.direction(of: Self.file("8", name: "a.pdf", mime: "application/pdf", senderName: nil),
                                                    me: Self.me), .received(from: nil))
    }

    func test_marks_oneByMonth_pointingAtItsFirstFile() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        let lateNovember = Date(timeIntervalSince1970: 1_796_000_000)
        let lateOctober = Date(timeIntervalSince1970: 1_793_000_000)
        let files = [
            Self.file("a", name: "a.pdf", mime: "application/pdf", at: lateNovember),
            Self.file("b", name: "b.pdf", mime: "application/pdf", at: lateNovember),
            Self.file("c", name: "c.pdf", mime: "application/pdf", at: lateOctober),
        ]

        let marks = ComposerFilesShelf.marks(for: files, calendar: calendar)

        XCTAssertEqual(marks.map(\.fileId), ["a", "c"])
        XCTAssertEqual(Set(marks.map(\.id)).count, 2)
    }

    /// Un hôte qui reçoit les fichiers (`onIngest`) montre l'onglet Fichiers en ligne, avant toute porte ;
    /// sans lui, la porte reste (commentaires d'une scène, feuille d'une scène).
    func test_route_filesServed_carriesItsOwnContent_otherwiseKeepsItsDoor() {
        XCTAssertEqual(ComposerDrawerPageRoute.route(.files, servedInline: false, filesServed: true), .content)
        XCTAssertEqual(ComposerDrawerPageRoute.route(.files, servedInline: false, filesServed: false), .door)
        XCTAssertEqual(ComposerDrawerPageRoute.route(.gallery, servedInline: false, filesServed: true), .door)
    }

    // MARK: - Le modèle de l'onglet

    @MainActor
    func test_load_readsOnce_cacheFirst() async {
        let reads = ReadCounter()
        let model = ComposerRecentFilesModel { await reads.next(Self.all) }

        await model.load()
        await model.load()

        XCTAssertEqual(model.files.map(\.attachmentId), ["1", "2", "3", "4"])
        XCTAssertTrue(model.isLoaded)
        let count = await reads.count
        XCTAssertEqual(count, 1)
    }

    @MainActor
    func test_pick_handsTheLocalCopyToTheHost_underItsOriginalName() async {
        let model = ComposerRecentFilesModel { [] }
        var received: [ComposerIngest] = []
        let copy = URL(fileURLWithPath: "/tmp/composer-files/x/Contrat.pdf")

        let attached = await model.pick(Self.contrat, attach: { received = $0 }, copy: { _ in copy })

        XCTAssertTrue(attached)
        XCTAssertEqual(received, [.file(url: copy, name: "Contrat.pdf", mime: "application/pdf")])
        XCTAssertNil(model.preparing)
    }

    @MainActor
    func test_pick_copyFails_attachesNothing() async {
        let model = ComposerRecentFilesModel { [] }
        var received: [ComposerIngest] = []

        let attached = await model.pick(Self.contrat, attach: { received = $0 }, copy: { _ in throw URLError(.notConnectedToInternet) })

        XCTAssertFalse(attached)
        XCTAssertTrue(received.isEmpty)
    }

    func test_safeName_keepsTheLeafOnly_neverAPath() {
        XCTAssertEqual(ComposerFileCopier.safeName("Contrat.pdf"), "Contrat.pdf")
        XCTAssertEqual(ComposerFileCopier.safeName("../../etc/passwd"), "passwd")
        XCTAssertEqual(ComposerFileCopier.safeName("  "), "fichier")
        XCTAssertEqual(ComposerFileCopier.safeName(".."), "fichier")
    }

    func test_meta_saysTheDirectionThenWhen() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        let now = Date(timeIntervalSince1970: 1_796_000_000)
        let yesterday = now.addingTimeInterval(-86_400)
        let sentYesterday = Self.file("9", name: "a.pdf", mime: "application/pdf", sender: Self.me, at: yesterday)

        let meta = ComposerFileMeta.text(for: sentYesterday, me: Self.me, now: now, calendar: calendar)

        let sent = String(localized: "composer.files.sent", defaultValue: "Envoyé", bundle: .main)
        let hier = String(localized: "composer.files.yesterday", defaultValue: "hier", bundle: .main)
        XCTAssertEqual(meta, "\(sent) · \(hier)")
    }
}

private actor ReadCounter {
    private(set) var count = 0
    func next(_ files: [ShareableFileAttachment]) -> [ShareableFileAttachment] {
        count += 1
        return files
    }
}
