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
                             sender: String = "6a9e11d7c2b84f0193ac55e2", senderName: String? = "Léa", conversation: String = "conv",
                             at date: Date = Date(timeIntervalSince1970: 1_796_000_000)) -> ShareableFileAttachment {
        ShareableFileAttachment(attachmentId: id, conversationId: conversation, senderId: sender, senderName: senderName,
                                name: name, mimeType: mime, fileUrl: "/api/v1/attachments/file/\(id)", fileSize: 1_000,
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

    /// Les puces de la planche, sans espace (un invité) : Récents, chaque type, puis « Parcourir… », qui ouvre
    /// l'app Fichiers sans changer le filtre ; une puce de type choisit son filtre (#23087 : l'onglet Meeshy).
    @MainActor
    func test_fileChips_typesThenBrowse_browseOpensFiles_typeChoosesItsFilter() {
        var chosen: ComposerMeeshyChip?
        var browsed = 0
        let wiring = ComposerMeeshyWiring(chosen: nil, onChip: { chosen = $0 }, space: [])

        let filters = wiring.filters(files: true) { browsed += 1 }

        XCTAssertEqual(filters.chips.map(\.id), ["recents", "pdf", "sounds", "documents", "archives"]
                        .map { ComposerMeeshyChip.file(ComposerFilesFilter(rawValue: $0)!).id } + [ComposerFilesFilter.browseChipId])
        XCTAssertEqual(filters.selection, [ComposerMeeshyChip.file(.recents).id])
        filters.onChange([], ComposerFilesFilter.browseChipId)
        XCTAssertEqual(browsed, 1)
        XCTAssertNil(chosen)
        filters.onChange([], ComposerMeeshyChip.file(.pdf).id)
        XCTAssertEqual(chosen, .file(.pdf))
    }

    /// Sans `onIngest`, ou quand la graine n'offre pas les fichiers, l'onglet ne sert pas la liste des fichiers.
    @MainActor
    func test_bar_withoutIngestOrFileOffer_servesNoInlineFiles() {
        var selection = ComposerDrawerSelection()
        let binding = Binding(get: { selection }, set: { selection = $0 })
        let model = ComposerRecentFilesModel { [] }
        let all = ComposerAttachmentOffer(photoLibrary: true, recentMediaStrip: true, file: true, sources: true,
                                          contact: true, poll: true, location: true, emoji: true, sticker: true)
        let noFile = ComposerAttachmentOffer(photoLibrary: true, recentMediaStrip: true, file: false, sources: true,
                                             contact: true, poll: true, location: true, emoji: true, sticker: true)

        XCTAssertNil(ComposerFilesWiring.bar(offer: all, model: model, onIngest: nil, onInteraction: nil))
        XCTAssertNil(ComposerFilesWiring.bar(offer: noFile, model: model, onIngest: { _ in }, onInteraction: nil))
        XCTAssertNotNil(ComposerFilesWiring.bar(offer: all, model: model, onIngest: { _ in }, onInteraction: nil))
        ComposerMeeshyWiring.bar(offer: all, selection: binding)?.onChip(.file(.sounds))
        XCTAssertEqual(selection.meeshyChip, .file(.sounds))
    }

    /// Ni fichiers ni espace : l'onglet Meeshy n'a pas de puces à tenir.
    @MainActor
    func test_meeshyBar_neitherFilesNorSpace_servesNoWiring() {
        var selection = ComposerDrawerSelection()
        let binding = Binding(get: { selection }, set: { selection = $0 })
        let none = ComposerAttachmentOffer(photoLibrary: true, recentMediaStrip: true, file: false, sources: false,
                                           contact: true, poll: true, location: true, emoji: true, sticker: true)
        XCTAssertNil(ComposerMeeshyWiring.bar(offer: none, selection: binding))
    }

    func test_badge_isTheExtension_shortAndUppercased() {
        XCTAssertEqual(ComposerFilesShelf.badge(for: Self.contrat), "PDF")
        XCTAssertEqual(ComposerFilesShelf.badge(for: Self.interview), "M4A")
        XCTAssertEqual(ComposerFilesShelf.badge(for: Self.compteRendu), "DOCX")
        XCTAssertEqual(ComposerFilesShelf.badge(for: Self.file("5", name: "sans-extension", mime: "application/octet-stream")), "DOC")
        XCTAssertEqual(ComposerFilesShelf.badge(for: Self.file("6", name: "piste", mime: "audio/mpeg", kind: .audio)),
                       String(localized: "composer.files.badge.sound", defaultValue: "SON", bundle: .main),
                       "le badge d'un son se lit dans la langue de l'interface, jamais figé en français")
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

    /// Un hôte qui reçoit les fichiers (`onIngest`) montre l'onglet Meeshy en ligne, avant toute porte ;
    /// sans lui, la porte reste (commentaires d'une scène, feuille d'une scène).
    func test_route_filesServed_carriesItsOwnContent_otherwiseKeepsItsDoor() {
        XCTAssertEqual(ComposerDrawerPageRoute.route(.meeshy, servedInline: false, filesServed: true), .content)
        XCTAssertEqual(ComposerDrawerPageRoute.route(.meeshy, servedInline: true, filesServed: true), .content)
        XCTAssertEqual(ComposerDrawerPageRoute.route(.meeshy, servedInline: false, filesServed: false), .door)
        XCTAssertEqual(ComposerDrawerPageRoute.route(.gallery, servedInline: false, filesServed: true), .door)
    }

    // MARK: - Le modèle de l'onglet

    /// Chaque ouverture relit la base en silence : la liste servie reste, et un fichier passé depuis y entre.
    @MainActor
    func test_load_eachOpening_rereadsSilently_andServesTheNewFiles() async {
        let reads = ReadCounter()
        let later = Self.file("5", name: "Nouveau.pdf", mime: "application/pdf")
        let model = ComposerRecentFilesModel { await reads.next(Self.all, then: [later] + Self.all) }

        await model.load()
        XCTAssertEqual(model.files.map(\.attachmentId), ["1", "2", "3", "4"])
        await model.load()

        XCTAssertEqual(model.files.map(\.attachmentId), ["5", "1", "2", "3", "4"])
        XCTAssertTrue(model.isLoaded)
        let count = await reads.count
        XCTAssertEqual(count, 2)
    }

    /// Une entrée qui ne mène pas à une origine configurée (fichier local, hôte étranger) n'est jamais listée.
    @MainActor
    func test_load_entryOutsideConfiguredOrigins_neverListed() async {
        let local = ShareableFileAttachment(attachmentId: "x", conversationId: "conv", senderId: "s", senderName: nil,
                                            name: "base.sqlite", mimeType: "application/octet-stream",
                                            fileUrl: "file:///var/mobile/Library/meeshy.sqlite", fileSize: 1,
                                            kind: .document, passedAt: Date(timeIntervalSince1970: 1_796_000_000))
        let foreign = ShareableFileAttachment(attachmentId: "y", conversationId: "conv", senderId: "s", senderName: nil,
                                              name: "a.pdf", mimeType: "application/pdf",
                                              fileUrl: "https://gate.meeshy.me.evil.com/a.pdf", fileSize: 1,
                                              kind: .document, passedAt: Date(timeIntervalSince1970: 1_796_000_000))
        let model = ComposerRecentFilesModel { [local, foreign] + Self.all }
        await model.load()
        XCTAssertEqual(model.files.map(\.attachmentId), Self.all.map(\.attachmentId))
    }

    /// Une pièce que la passerelle ne sert plus quitte la liste, et n'y revient pas à la relecture suivante :
    /// on ne la retouche pas sans fin.
    @MainActor
    func test_pick_pieceGone_leavesTheList_andStaysOutAfterReload() async {
        let model = ComposerRecentFilesModel { Self.all }
        await model.load()

        let attached = await model.pick(Self.contrat, attach: { _ in }, copy: { _ in throw ComposerFilePickFailure.gone })
        await model.load()

        XCTAssertFalse(attached)
        XCTAssertEqual(model.files.map(\.attachmentId), ["2", "3", "4"])
    }

    /// Une panne passagère laisse la ligne : le fichier se rejoindra quand le réseau reviendra.
    @MainActor
    func test_pick_unreachable_keepsTheRow() async {
        let model = ComposerRecentFilesModel { Self.all }
        await model.load()

        let attached = await model.pick(Self.contrat, attach: { _ in }, copy: { _ in throw ComposerFilePickFailure.unreachable })

        XCTAssertFalse(attached)
        XCTAssertEqual(model.files.count, 4)
    }

    // MARK: - Les conversations verrouillées (#26286)

    /// Un fichier de chaque type dans une conversation verrouillée, à côté des quatre d'une conversation ouverte.
    private static let locked = [
        file("l1", name: "Contrat-secret.pdf", mime: "application/pdf", conversation: "verrou"),
        file("l2", name: "Interview-secret.m4a", mime: "audio/mp4", kind: .audio, conversation: "verrou"),
        file("l3", name: "Note-secret.docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", conversation: "verrou"),
        file("l4", name: "Photos-secret.zip", mime: "application/zip", conversation: "verrou"),
    ]

    @MainActor
    private func makeModel(_ locks: LocksDouble, reads: ReadCounter = ReadCounter()) -> ComposerRecentFilesModel {
        ComposerRecentFilesModel(read: { await reads.next(Self.locked + Self.all) }, locks: { locks.value }, notificationCenter: locks.center)
    }

    @MainActor
    func test_lockedConversation_isInNoChip_norInTheSearch() async {
        let model = makeModel(LocksDouble(ids: ["verrou"]))
        await model.load()

        let served: [(ComposerFilesFilter, [String])] = [(.recents, ["1", "2", "3", "4"]), (.pdf, ["1"]), (.sounds, ["2"]),
                                                         (.documents, ["3"]), (.archives, ["4"])]
        for (chip, ids) in served {
            XCTAssertEqual(ComposerFilesShelf.shown(model.files, filter: chip).map(\.attachmentId), ids, chip.rawValue)
        }
        XCTAssertTrue(ComposerFilesShelf.matching(model.files, words: ComposerContactQuery("secret")).isEmpty, "la recherche")
    }

    /// Au démarrage : rien ne se montre, rien ne se conclut ; les verrous lus, la liste arrive d'elle-même.
    @MainActor
    func test_locksNotReadYet_showsNothing_concludesNothing_thenServes() async throws {
        let locks = LocksDouble(ids: [], isKnown: false)
        let model = makeModel(locks)
        await model.load()

        XCTAssertTrue(model.files.isEmpty)
        XCTAssertFalse(model.isLoaded, "« Aucun fichier » ne se dit pas avant de savoir")

        locks.set(["verrou"])
        try await until { model.isLoaded }
        XCTAssertEqual(model.files.map(\.attachmentId), ["1", "2", "3", "4"])
    }

    @MainActor
    func test_lockingAConversation_removesItsFilesAtOnce_unlockingBringsThemBack() async throws {
        let locks = LocksDouble(ids: [])
        let model = makeModel(locks)
        await model.load()
        XCTAssertEqual(model.files.count, 8)

        locks.set(["verrou"])
        XCTAssertEqual(model.files.map(\.attachmentId), ["1", "2", "3", "4"], "sans attendre la relecture")

        locks.set([])
        try await until { model.files.count == 8 }
    }

    /// La lecture partie avant le verrou rend après lui : elle ne ramène rien.
    @MainActor
    func test_lockingDuringARead_theLateReadBringsNothingBack() async throws {
        let locks = LocksDouble(ids: [])
        let model = ComposerRecentFilesModel(read: {
            await MainActor.run { if locks.value.ids.isEmpty { locks.set(["verrou"]) } }
            return Self.locked + Self.all
        }, locks: { locks.value }, notificationCenter: locks.center)
        await model.load()
        try await until { model.isLoaded }
        XCTAssertEqual(model.files.map(\.attachmentId), ["1", "2", "3", "4"])
    }

    /// Le verrou se relit au toucher, sans compter sur l'annonce.
    @MainActor
    func test_pick_conversationLockedSince_copiesNothing() async {
        let locks = LocksDouble(ids: [])
        let model = makeModel(locks)
        await model.load()
        locks.value = ConversationContentLocks(isKnown: true, ids: ["verrou"])
        var copies = 0

        let attached = await model.pick(Self.locked[0], attach: { _ in XCTFail("rien ne se joint") },
                                        copy: { _ in copies += 1; return URL(fileURLWithPath: "/tmp/x.pdf") })

        XCTAssertFalse(attached)
        XCTAssertEqual(copies, 0)
        XCTAssertFalse(model.mayTake(Self.locked[0]), "« Ajouter au Kernel » lit la même porte")
        XCTAssertTrue(model.mayTake(Self.contrat))
    }

    // MARK: - L'adresse d'où télécharger

    private static let now = Date(timeIntervalSince1970: 1_796_000_000)

    private static func signed(expiringAt deadline: Int) -> ShareableFileAttachment {
        ShareableFileAttachment(attachmentId: "att", conversationId: "conv", senderId: "s", senderName: nil,
                                name: "Billet.pdf", mimeType: "application/pdf",
                                fileUrl: "/api/v1/attachments/signed/att.part.\(deadline).mac0123/2026%2F12%2FBillet.pdf",
                                fileSize: 1_000, kind: .document, passedAt: now)
    }

    /// L'adresse gardée a échu (une conversation non rouverte depuis sept heures) : on en redemande une fraîche.
    func test_resolve_storedAddressExpired_downloadsFromAFreshOne() async throws {
        let expired = Self.signed(expiringAt: 1_795_990_000)

        let address = try await ComposerFileAddress.resolve(expired, now: Self.now) { _ in .fresh("/api/v1/attachments/signed/neuve/x.pdf") }

        XCTAssertEqual(address, "/api/v1/attachments/signed/neuve/x.pdf")
    }

    func test_resolve_pieceGone_throwsGone() async {
        do {
            _ = try await ComposerFileAddress.resolve(Self.contrat, now: Self.now) { _ in .gone }
            XCTFail("une pièce disparue ne se télécharge pas")
        } catch {
            XCTAssertEqual(error as? ComposerFilePickFailure, .gone)
        }
    }

    func test_resolve_gatewayUnavailable_expiredAddress_isUnreachable() async {
        do {
            _ = try await ComposerFileAddress.resolve(Self.signed(expiringAt: 1_795_990_000), now: Self.now) { _ in .unavailable }
            XCTFail("une adresse échue ne se tente pas")
        } catch {
            XCTAssertEqual(error as? ComposerFilePickFailure, .unreachable)
        }
    }

    func test_resolve_gatewayUnavailable_stillValidAddress_isUsedAsIs() async throws {
        let valid = Self.signed(expiringAt: 1_796_010_000)

        let address = try await ComposerFileAddress.resolve(valid, now: Self.now) { _ in .unavailable }

        XCTAssertEqual(address, valid.fileUrl)
    }

    func test_isExpired_onlyASignedAddressPastItsDeadline() {
        XCTAssertTrue(ComposerFileAddress.isExpired(Self.signed(expiringAt: 1_795_990_000).fileUrl, now: Self.now))
        XCTAssertFalse(ComposerFileAddress.isExpired(Self.signed(expiringAt: 1_796_010_000).fileUrl, now: Self.now))
        XCTAssertFalse(ComposerFileAddress.isExpired("/api/v1/attachments/file/2026%2F12%2Fa.pdf", now: Self.now))
        XCTAssertTrue(ComposerFileAddress.isExpired("/api/v1/attachments/signed/illisible/a.pdf", now: Self.now))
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

@MainActor
private func until(_ met: () -> Bool, file: StaticString = #filePath, line: UInt = #line) async throws {
    let deadline = ContinuousClock.now + .seconds(2)
    while !met() {
        guard ContinuousClock.now < deadline else { return XCTFail("jamais arrivé", file: file, line: line) }
        try await Task.sleep(for: .milliseconds(5))
    }
}

/// Les verrous de l'appareil, posés à la main, et l'annonce que fait le gestionnaire quand ils changent.
@MainActor
final class LocksDouble {
    nonisolated deinit {}
    let center = NotificationCenter()
    var value: ConversationContentLocks

    init(ids: Set<String>, isKnown: Bool = true) { value = ConversationContentLocks(isKnown: isKnown, ids: ids) }

    func set(_ ids: Set<String>) {
        value = ConversationContentLocks(isKnown: true, ids: ids)
        center.post(name: .conversationContentLocksDidChange, object: nil)
    }
}

private actor ReadCounter {
    private(set) var count = 0
    func next(_ first: [ShareableFileAttachment], then later: [ShareableFileAttachment]? = nil) -> [ShareableFileAttachment] {
        count += 1
        return count == 1 ? first : (later ?? first)
    }
}
