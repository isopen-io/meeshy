import SwiftUI
import XCTest
@testable import Meeshy
import MeeshySDK

/// K2 / K3 (#22450) — le Kernel ouvert dans l'onglet Meeshy : ses puces, sa
/// rangée de récents, et la carte « Quand le Kernel se referme » d'un dossier à
/// code propre, telles que la planche `Meeshy-Kernel.dc.html` les dessine.
@MainActor
final class KernelHomeLayoutTests: XCTestCase {

    // MARK: - K1 · le pavé dans le panneau

    /// #22964 — un vocal n'est pas une musique : le dossier des sons s'appelle « Audio » (planche G6).
    func test_theSoundsFolder_isCalledAudio_inEveryLanguage() throws {
        for (language, expected) in ["fr": "Audio", "en": "Audio", "de": "Audio", "es": "Audio", "it": "Audio",
                                     "pt-BR": "Áudio", "ar": "الصوتيات"] {
            let path = try XCTUnwrap(Bundle.main.path(forResource: language, ofType: "lproj"), language)
            let table = try XCTUnwrap(Bundle(path: path))
            XCTAssertEqual(table.localizedString(forKey: "kernel.category.audio", value: nil, table: nil), expected, language)
        }
        XCTAssertEqual(KernelCategoryLabel.title(.audio),
                       Bundle.main.localizedString(forKey: "kernel.category.audio", value: nil, table: nil))
    }

    /// #24524 — le pied « Code propre par catégorie » tient dans l'épure, dans chaque langue.
    func test_theOwnCodesFooter_fitsEightyCharacters_inEveryLanguage() throws {
        for language in ["fr", "en", "de", "es", "it", "pt-BR", "ar"] {
            let path = try XCTUnwrap(Bundle.main.path(forResource: language, ofType: "lproj"), language)
            let footer = try XCTUnwrap(Bundle(path: path))
                .localizedString(forKey: "kernel.settings.ownCodesFooter", value: nil, table: nil)
            XCTAssertNotEqual(footer, "kernel.settings.ownCodesFooter", language)
            XCTAssertLessThanOrEqual(footer.count, 80, language)
        }
    }

    func test_raised_thePadNeedsTheLargePanel_neverLowersIt() {
        XCTAssertEqual(ComposerPanelDetent.compact.raised(to: .large), .large)
        XCTAssertEqual(ComposerPanelDetent.medium.raised(to: .large), .large)
        XCTAssertEqual(ComposerPanelDetent.large.raised(to: .medium), .large)
    }

    /// Le câblage entier : le pavé apparaît DANS une page du panneau, la page le demande, le panneau monte.
    func test_unlockPad_mountedUnderThePanelRequests_raisesThePanelToLarge() throws {
        let model = KernelVaultModel(service: MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3)),
                                     opaque: MockKernelOpaque(), backgroundTasks: RecordingBackgroundTasks())
        let recorder = DetentRecorder()
        render(PanelHarness(model: model, recorder: recorder))

        XCTAssertEqual(recorder.detents.last, .large)
    }

    /// Le câblage de l'assistant : une étape numérotée DANS une page du panneau le fait monter à sa grande hauteur.
    func test_setupView_numberedStepUnderThePanel_raisesThePanelToLarge() throws {
        let model = try Self.setupModel()
        model.beginSetup()
        model.setupFlow.continueFromKind()
        XCTAssertNotNil(model.setupFlow.stepNumber)
        let recorder = DetentRecorder()

        render(SetupPanelHarness(model: model, recorder: recorder))

        XCTAssertEqual(recorder.detents.last, .large)
    }

    /// La bienvenue N0 (l'état d'un assistant neuf, avant « Commencer ») laisse le panneau où il est.
    func test_setupView_welcomeUnderThePanel_leavesThePanelWhereItIs() throws {
        let model = try Self.setupModel()
        XCTAssertEqual(model.setupFlow.step, .welcome)
        XCTAssertNil(model.setupFlow.stepNumber)
        let recorder = DetentRecorder()

        render(SetupPanelHarness(model: model, recorder: recorder))

        XCTAssertEqual(recorder.detents, [])
    }

    private static func setupModel() throws -> KernelVaultModel {
        KernelVaultModel(service: MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3)),
                         opaque: MockKernelOpaque(), backgroundTasks: RecordingBackgroundTasks())
    }

    private struct SetupPanelHarness: View {
        let model: KernelVaultModel
        let recorder: DetentRecorder
        @State private var detent = ComposerPanelDetent.compact
        @State private var fieldFocused = false

        var body: some View {
            KernelSetupView(model: model, onClose: {})
                .modifier(ComposerPanelPageRequests(fieldFocused: $fieldFocused, detent: $detent, reduceMotion: true))
                .adaptiveOnChange(of: detent) { _, value in recorder.detents.append(value) }
        }
    }

    private final class DetentRecorder {
        var detents: [ComposerPanelDetent] = []
    }

    private struct PanelHarness: View {
        let model: KernelVaultModel
        let recorder: DetentRecorder
        @State private var detent = ComposerPanelDetent.compact
        @State private var fieldFocused = false

        var body: some View {
            KernelUnlockView(model: model, info: model.lockInfo, onCancel: {})
                .modifier(ComposerPanelPageRequests(fieldFocused: $fieldFocused, detent: $detent, reduceMotion: true))
                .adaptiveOnChange(of: detent) { _, value in recorder.detents.append(value) }
        }
    }

    private var window: UIWindow?

    private func render(_ view: some View) {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        window.rootViewController = UIHostingController(rootView: view)
        window.makeKeyAndVisible()
        self.window = window
        for _ in 0..<8 {
            window.layoutIfNeeded()
            RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        }
    }

    override func tearDown() async throws {
        window?.rootViewController = nil
        window?.isHidden = true
        window = nil
        try await super.tearDown()
    }

    /// #26179 — la phrase de la porte, dans chaque langue : elle dit de SAISIR le code KERNEL.
    func test_unlockPhrase_asksForTheKernelCode_inEveryLanguage() throws {
        let phrases = try ["ar", "de", "en", "es", "fr", "it", "pt-BR"].map { language in
            let bundle = try XCTUnwrap(Bundle.main.path(forResource: language, ofType: "lproj").flatMap(Bundle.init(path:)), language)
            let phrase = bundle.localizedString(forKey: "kernel.unlock.prompt", value: nil, table: nil)
            XCTAssertTrue(phrase.contains("Kernel"), "\(language) : \(phrase)")
            if language == "fr" { XCTAssertEqual(phrase, "Saisis ton code Kernel") }
            return phrase
        }
        XCTAssertEqual(Set(phrases).count, phrases.count)
        XCTAssertEqual(KernelUnlockView.title(category: nil), String(localized: "kernel.unlock.prompt"))
    }

    /// Au repos, la porte ne dit qu'une phrase, lue une fois, à l'ouverture comme à l'ajout ; aucun élément vide.
    func test_unlockPage_atRest_saysOnePhrase_once() throws {
        for forKeeping in [false, true] {
            for category in [KernelCategory?.none, .video] {
                let above = try Self.linesAboveThePad(failures: 0, category: category, forKeeping: forKeeping)
                XCTAssertEqual(above, [KernelUnlockView.title(category: category)], "garder : \(forKeeping)")
            }
        }
        XCTAssertTrue(KernelUnlockView.title(category: .video).contains(KernelCategoryLabel.title(.video)))
    }

    /// Après un échec, la seconde ligne dit les essais restants, et les touches ne bougent pas.
    func test_unlockPage_afterAFailure_warnsUnderThePhrase_withoutMovingTheKeys() throws {
        let failed = try KernelVaultModelTests.status(failures: 1, before: 2)
        let model = KernelVaultModel(service: MockKernelService(status: failed), opaque: MockKernelOpaque(),
                                     backgroundTasks: RecordingBackgroundTasks())
        let info = Self.lockInfo(failures: 1)
        let warning = try XCTUnwrap(KernelUnlockView.remaining(info))
        let calm = Self.unlockScreen(model: model, info: Self.lockInfo(failures: 0), category: nil, forKeeping: false)
        let warned = Self.unlockScreen(model: model, info: info, category: nil, forKeeping: false)

        XCTAssertTrue(warned.labels.contains(KernelUnlockView.title(category: nil)))
        XCTAssertTrue(warned.labels.contains(warning), "\(warned.labels)")
        XCTAssertEqual(try XCTUnwrap(calm.frame(labeled: "5")).minY, try XCTUnwrap(warned.frame(labeled: "5")).minY, accuracy: 0.5)
        calm.dismount()
        warned.dismount()
    }

    /// Petit iPhone, plus grand texte : la page dépasse l'écran, et défile jusqu'au 0 et au code alphanumérique, entiers.
    func test_unlockPage_smallScreenAtTheLargestText_scrollsToItsEnd() throws {
        let size = CGSize(width: 320, height: 568)
        let last = String(localized: "kernel.pin.useAlphanumeric")
        for category in [KernelCategory?.none, .image] {
            let name = category.map { "\($0)" } ?? "Kernel"
            let model = KernelVaultModel(service: MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3)),
                                         opaque: MockKernelOpaque(), backgroundTasks: RecordingBackgroundTasks())
            let screen = RenderedScreen(KernelUnlockView(model: model, info: Self.lockInfo(failures: 0), category: category, onCancel: {})
                .dynamicTypeSize(.accessibility5), size: size)
            let window = try XCTUnwrap(screen.root.window, name)
            let page = try XCTUnwrap(Self.tallestScroll(in: window), "\(name) : rien ne défile")
            XCTAssertGreaterThan(try XCTUnwrap(screen.frame(labeled: last), name).maxY, size.height, "\(name) : tout tient déjà, le témoin ne prouve rien")

            XCTAssertTrue(page.isScrollEnabled, name)
            page.setContentOffset(CGPoint(x: 0, y: page.contentSize.height - page.bounds.height + page.adjustedContentInset.bottom), animated: false)
            RunLoop.main.run(until: Date().addingTimeInterval(0.3))

            for label in ["0", last] {
                let frame = try XCTUnwrap(screen.frame(labeled: label), "\(name) : \(label)")
                XCTAssertGreaterThanOrEqual(frame.minY, 0, "\(name) : \(label)")
                XCTAssertLessThanOrEqual(frame.maxY, size.height, "\(name) : \(label)")
                XCTAssertGreaterThanOrEqual(frame.minX, 0, "\(name) : \(label)")
                XCTAssertLessThanOrEqual(frame.maxX, size.width, "\(name) : \(label)")
            }
            try Self.keepCapture(of: screen, named: "kernel-ax5-au-bout-\(name)")
            screen.dismount()
        }
    }

    private static func tallestScroll(in view: UIView) -> UIScrollView? {
        let mine = (view as? UIScrollView).map { [$0] } ?? []
        return (mine + view.subviews.compactMap(tallestScroll)).max { $0.contentSize.height < $1.contentSize.height }
    }

    private static func unlockScreen(model: KernelVaultModel, info: KernelLockInfo, category: KernelCategory?,
                                     forKeeping: Bool) -> RenderedScreen {
        RenderedScreen(KernelUnlockView(model: model, info: info, category: category, onCancel: {})
            .environment(\.kernelUnlockIsForKeeping, forKeeping), size: CGSize(width: 402, height: 780))
    }

    /// Ce que VoiceOver lit de la phrase à la première touche, hors des points du code (14 pt de haut).
    private static func linesAboveThePad(failures: Int, category: KernelCategory?, forKeeping: Bool) throws -> [String] {
        let model = KernelVaultModel(service: MockKernelService(status: try KernelVaultModelTests.status(failures: failures, before: 3)),
                                     opaque: MockKernelOpaque(), backgroundTasks: RecordingBackgroundTasks())
        let screen = unlockScreen(model: model, info: lockInfo(failures: failures), category: category, forKeeping: forKeeping)
        defer { screen.dismount() }
        let phrase = try XCTUnwrap(screen.frame(labeled: KernelUnlockView.title(category: category)))
        let key = try XCTUnwrap(screen.frame(labeled: "1"))
        let nodes = screen.nodes.filter { $0.frame.minY >= phrase.minY - 1 && $0.frame.maxY <= key.minY && $0.frame.height > 15 }
        // L'outil rend un même élément deux fois, au même cadre ; un autre cadre serait une seconde lecture.
        return nodes.enumerated().filter { index, node in
            !nodes[..<index].contains { $0.label == node.label && $0.frame == node.frame }
        }.compactMap(\.element.label)
    }

    // MARK: - K2 · les puces filtrent un seul contenu (#23820)

    /// Récents d'abord, puis un type par dossier, puis « Réglages » : plus aucune carte de dossier à ouvrir.
    func test_chips_recentsThenOneTypePerFolderThenSettings() {
        XCTAssertEqual(KernelHomeChip.scrolling + KernelHomeChip.pinned,
                       [.recents, .images, .videos, .documents, .music, .settings])
    }

    /// #26777 — « Chats » suit « Récents » : au bout de la rangée, elle serait hors de l'écran. Quand on choisit une pièce à
    /// envoyer, elle n'y est pas.
    func test_chips_theKeptChatsFollowTheRecents_onlyWhenBrowsing() {
        XCTAssertEqual(KernelHomeChip.scrolling(servesMessages: true, showsChats: true).prefix(3), [.recents, .chats, .messages])
        XCTAssertEqual(KernelHomeChip.scrolling(servesMessages: false, showsChats: true).prefix(2), [.recents, .chats])
        XCTAssertFalse(KernelHomeChip.scrolling(servesMessages: true).contains(.chats))
        XCTAssertNil(KernelHomeChip.chats.folder)
        XCTAssertTrue(KernelHomeChip.chats.isReadApart, "la recherche du panneau lit des pièces, pas des chats")
    }

    func test_home_opensOnTheRecents() {
        XCTAssertEqual(KernelHomeChip.home, .recents)
    }

    /// Une puce de type montre SON dossier ; Récents en montre plusieurs, Réglages aucun.
    func test_chips_aTypeChipShowsItsFolder_recentsAndSettingsShowNone() {
        XCTAssertEqual(KernelHomeChip.images.folder, .image)
        XCTAssertEqual(KernelHomeChip.videos.folder, .video)
        XCTAssertEqual(KernelHomeChip.documents.folder, .document)
        XCTAssertEqual(KernelHomeChip.music.folder, .audio)
        XCTAssertNil(KernelHomeChip.recents.folder)
        XCTAssertNil(KernelHomeChip.settings.folder)
    }

    /// Récents : chaque photo et chaque vidéo des dossiers lisibles, du plus récent au plus ancien, sans perte ni doublon.
    func test_feed_mergesTheFolders_newestFirst() {
        let day = { (d: Double) in Date(timeIntervalSince1970: d * 86_400) }
        let merged = KernelFeed.merged([[("photo", day(3)), ("photo-2", day(1))], [("clip", day(2))], []]) { $0.1 }
        XCTAssertEqual(merged.map(\.0), ["photo", "clip", "photo-2"])
    }

    /// Récents ne montre que des photos et des vidéos, et jamais un dossier à code propre.
    func test_feed_recents_photosAndVideosOfFoldersThatInheritTheKernelCode() {
        XCTAssertEqual(KernelFeed.recentFolders(readable: { _ in true }, mode: { _ in .inherited }), [.image, .video])
        XCTAssertEqual(KernelFeed.recentFolders(readable: { _ in true }, mode: { $0 == .video ? .ownCode : .inherited }), [.image])
        XCTAssertEqual(KernelFeed.recentFolders(readable: { $0 != .image }, mode: { _ in .inherited }), [.video])
    }

    /// Le défilement infini : la fenêtre grandit d'une page à la dernière tuile, sans jamais dépasser le contenu.
    func test_feed_window_growsByOnePage_neverBeyondTheContent() {
        XCTAssertEqual(KernelFeed.extended(KernelFeed.pageSize, total: 500), 2 * KernelFeed.pageSize)
        XCTAssertEqual(KernelFeed.extended(KernelFeed.pageSize, total: KernelFeed.pageSize + 7), KernelFeed.pageSize + 7)
        XCTAssertEqual(KernelFeed.extended(KernelFeed.pageSize, total: 3), 3)
    }

    /// Un dossier se relit s'il n'a jamais été lu, ou si son compte servi a changé (ajout, retrait, autre appareil).
    func test_feed_needsListing_neverListedOrCountChanged() {
        XCTAssertTrue(KernelFeed.needsListing(listed: nil, served: nil))
        XCTAssertTrue(KernelFeed.needsListing(listed: 3, served: 4))
        XCTAssertFalse(KernelFeed.needsListing(listed: 4, served: 4))
        XCTAssertFalse(KernelFeed.needsListing(listed: 4, served: nil), "un compte inconnu ne relance rien")
    }

    // MARK: - La sélection multiple (#23821)

    func test_selection_longPressOpensItWithTheHeldTile_touchesToggle_cancelEmptiesIt() {
        var selection = KernelSelection()
        XCTAssertFalse(selection.isActive)

        selection.begin(with: "a")
        selection.toggle("b")
        selection.toggle("c")
        selection.toggle("b")

        XCTAssertTrue(selection.isActive)
        XCTAssertEqual(selection.ids, ["a", "c"], "l'ordre des coches est l'ordre d'envoi")
        selection.end()
        XCTAssertFalse(selection.isActive)
        XCTAssertTrue(selection.ids.isEmpty)
    }

    func test_selection_aTouchOutsideTheMode_selectsNothing() {
        var selection = KernelSelection()
        selection.toggle("a")
        XCTAssertTrue(selection.ids.isEmpty)
    }

    func test_selection_picked_keepsTheOrderOfTheChecks_andDropsWhatIsGone() {
        var selection = KernelSelection()
        selection.begin(with: "c")
        selection.toggle("gone")
        selection.toggle("a")

        XCTAssertEqual(selection.picked(from: ["a", "b", "c"], id: { $0 }), ["c", "a"])
    }

    /// #23821 — supprimer trois éléments dont un est refusé : le refus se dit, et l'élément qui reste est encore coché.
    func test_deletingASelection_saysTheRefusal_andKeepsWhatIsLeftChecked() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        let model = try await phone.openKernel()
        for name in ["a.jpg", "b.jpg", "c.jpg"] { _ = await model.add(.photo(name)) }
        let listed = try XCTUnwrap(model.entries[.image])
        XCTAssertEqual(listed.count, 3)
        phone.gateway.refuse("DELETE /me/kernel/items/:id", 500, "SERVER_ERROR", after: 1)

        let left = await KernelBatchDeletion.run(listed, in: model)

        XCTAssertEqual(left.map(\.id), [listed[1].id])
        XCTAssertEqual(model.entries[.image]?.map(\.id), left.map(\.id))
        XCTAssertNotNil(model.lastError, "l'écran a de quoi dire l'échec")
        var selection = KernelSelection()
        selection.resume(with: left.map(\.id))
        XCTAssertTrue(selection.isActive)
        XCTAssertEqual(selection.ids, [listed[1].id])
    }

    func test_selection_resume_neverTouchesASelectionBegunMeanwhile_norOpensAnEmptyOne() {
        var selection = KernelSelection()
        selection.resume(with: [])
        XCTAssertFalse(selection.isActive)
        selection.begin(with: "a")
        selection.resume(with: ["b"])
        XCTAssertEqual(selection.ids, ["a"])
    }

    /// Sortir du Kernel pendant la suppression : rien d'autre ne s'efface.
    func test_deletingASelection_afterLeaving_deletesNothing() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        let model = try await phone.openKernel()
        for name in ["a.jpg", "b.jpg"] { _ = await model.add(.photo(name)) }
        let listed = try XCTUnwrap(model.entries[.image])
        await model.leave().value

        let left = await KernelBatchDeletion.run(listed, in: model)

        XCTAssertEqual(left.count, 2)
        XCTAssertEqual(phone.gateway.items.count, 2)
    }

    /// #22931 — les pastilles suivent l'ordre du toucher ; retirer la première renumérote.
    func test_selection_numbersFollowTheTouchOrder() {
        var selection = KernelSelection()
        selection.begin(with: "b")
        selection.toggle("a")
        XCTAssertEqual(selection.number(of: "b"), 1)
        XCTAssertEqual(selection.number(of: "a"), 2)
        XCTAssertNil(selection.number(of: "c"))
        selection.toggle("b")
        XCTAssertEqual(selection.number(of: "a"), 1)
    }

    /// #22931 — le plafond du panneau : un élément de trop se refuse, retirer reste possible.
    func test_selection_atTheCapOfThePanel_refusesOneMore_andStillLetsGo() {
        var selection = KernelSelection()
        selection.cap = 2
        selection.begin(with: "a")
        XCTAssertTrue(selection.toggle("b"))
        XCTAssertFalse(selection.toggle("c"))
        XCTAssertEqual(selection.ids, ["a", "b"])
        XCTAssertTrue(selection.toggle("a"))
        XCTAssertTrue(selection.toggle("c"))
        XCTAssertEqual(selection.ids, ["b", "c"])
    }

    /// #22931, loi 4 — la zone est pleine : la sélection ne s'ouvre pas ; elle s'ouvre dès qu'une place se libère.
    func test_selection_whenTheHostIsFull_neverOpens() {
        var selection = KernelSelection()
        selection.cap = 0
        XCTAssertFalse(selection.begin(with: "a"))
        XCTAssertFalse(selection.isActive)
        selection.cap = 1
        XCTAssertTrue(selection.begin(with: "a"))
        XCTAssertFalse(selection.begin(with: "b"))
        XCTAssertEqual(selection.ids, ["a"])
    }

    /// #22931 — le verbe compte ce qui rejoint la zone : rien ne part du Kernel.
    func test_selectionBar_sending_saysHowManyLeave() {
        let screen = RenderedScreen(KernelSelectionBar(count: 2, sends: true, onCancel: {}, onSend: {}, onDelete: {}),
                                    size: CGSize(width: 402, height: 200))
        XCTAssertNotNil(screen.frame(labeled: ComposerAddPanelVerbLaw.Action.attach(count: 2).title))
        XCTAssertTrue(ComposerAddPanelVerbLaw.Action.attach(count: 2).title.contains("2"))
        screen.dismount()
    }

    /// Choisir montre l'élément avant de l'envoyer ; gérer ouvre la visionneuse ; en sélection, un toucher coche.
    func test_touch_picking_previews_browsing_views_selecting_toggles() {
        XCTAssertEqual(KernelEntryTouch.resolve(picking: true), .previewToSend)
        XCTAssertEqual(KernelEntryTouch.resolve(picking: false), .view)
        XCTAssertEqual(KernelEntryTouch.resolve(picking: true, selecting: true), .toggle)
        XCTAssertEqual(KernelEntryTouch.resolve(picking: false, selecting: true), .toggle)
    }

    /// #23822 — envoyer ne demande plus de confirmation : aucun dialogue sur le chemin d'envoi, une seule visionneuse.
    func test_homeView_sendsWithoutConfirmation_andDeclaresOneViewer() throws {
        let home = try String(contentsOf: Self.kernelFolder.appendingPathComponent("KernelHomeView.swift"), encoding: .utf8)
        XCTAssertFalse(home.contains(".navigationTitle("), "aucune pile de navigation : le titre est inerte")
        XCTAssertEqual(home.components(separatedBy: "KernelViewerView(").count - 1, 1, "une seule visionneuse")
        XCTAssertFalse(home.contains("confirmationDialog"), "l'envoi d'un élément du Kernel ne se confirme plus")
        XCTAssertFalse(home.contains("KernelPickExit"))
    }

    private static var kernelFolder: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Kernel")
    }

    /// Le RENDU, pas la constante : sur un écran étroit et à une taille d'accessibilité, les puces qui filtrent
    /// débordent et défilent, « Réglages » reste entière à l'écran.
    func test_settingsChip_narrowScreenAtAccessibilitySize_staysEntirelyOnScreen() throws {
        let width: CGFloat = 320
        let screen = RenderedScreen(
            KernelHomeChipsBar(selected: .recents, onShow: { _ in }, onSettings: {}).dynamicTypeSize(.accessibility3),
            size: CGSize(width: width, height: 400))

        let settings = try XCTUnwrap(screen.frame(of: KernelHomeChipsBar.settingsIdentifier))

        XCTAssertGreaterThan(settings.minX, 0)
        XCTAssertLessThanOrEqual(settings.maxX, width)
        screen.dismount()
    }

    /// Le Kernel ouvert entier, à la plus grande taille, à la largeur d'un iPhone : rien ne déborde du panneau —
    /// ni « Réglages », ni « Sortir », sous la phrase qui dit comment ajouter.
    func test_home_largestAccessibilitySize_nothingSpillsOutOfThePanel() async throws {
        let width: CGFloat = 402
        let model = try await Self.openedModel()
        let screen = RenderedScreen(KernelHomeView(model: model, onExit: {}).dynamicTypeSize(.accessibility5),
                                    size: CGSize(width: width, height: 874))

        let settings = try XCTUnwrap(screen.frame(of: KernelHomeChipsBar.settingsIdentifier))
        let exit = try XCTUnwrap(screen.frame(labeledPrefix: KernelHomeCopy.exit))

        XCTAssertGreaterThanOrEqual(settings.minX, 0)
        XCTAssertLessThanOrEqual(settings.maxX, width, "Réglages déborde : \(settings)")
        XCTAssertGreaterThanOrEqual(exit.minX, 0, "Sortir déborde : \(exit)")
        XCTAssertLessThanOrEqual(exit.maxX, width, "Sortir déborde : \(exit)")
        try Self.keepCapture(of: screen, named: "kernel-k2-ax5")
        screen.dismount()
    }

    /// #22848 — les tuiles gardent la marge des puces ; aucune ne touche le bord de l'écran.
    func test_grid_keepsItsMargins() throws {
        let width: CGFloat = 402
        let entries = try (0..<6).map { try KernelVaultModelTests.entry(id: "tuile-\($0)") }
        let screen = RenderedScreen(
            KernelEntryGrid(entries: entries, selection: KernelSelection(), onTouch: { _ in }, onHold: { _ in }),
            size: CGSize(width: width, height: 874))
        let frames = try entries.map { try XCTUnwrap(screen.frame(labeledPrefix: $0.manifest.name)) }
        XCTAssertGreaterThanOrEqual(try XCTUnwrap(frames.map(\.minX).min()), KernelTileGrid.margin - 0.5)
        XCTAssertLessThanOrEqual(try XCTUnwrap(frames.map(\.maxX).max()), width - KernelTileGrid.margin + 0.5)
        XCTAssertGreaterThan(KernelTileGrid.margin, 0)
        screen.dismount()
    }

    /// La recette visuelle d'un témoin de disposition : la capture rendue, dans le dossier temporaire de l'hôte.
    private static func keepCapture(of screen: RenderedScreen, named name: String) throws {
        guard let data = screen.snapshotPNG() else { return }
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("\(name).png")
        try data.write(to: url)
        print("RECETTE-22450 capture : \(url.path)")
    }

    private static func openedModel() async throws -> KernelVaultModel {
        let exportKey = Data((0..<64).map { UInt8($0) })
        let grant = try KernelVaultModelTests.grant(exportKey: exportKey, masterKey: KernelCrypto.randomKey())
        let model = KernelVaultModel(service: MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3), grant: grant),
                                     opaque: MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel()),
                                     backgroundTasks: RecordingBackgroundTasks())
        _ = await model.unlock(code: "code-du-kernel-1")
        XCTAssertTrue(model.isOpen)
        return model
    }

    // MARK: - Le champ alphanumérique rend la place au clavier

    func test_fieldFocusReport_focusThenLeave_thePanelShrinksThenGetsItsHeightBack() {
        let driver = FocusDriver()
        let recorder = FocusRecorder()
        render(FocusHarness(driver: driver, recorder: recorder))

        driver.focused = true
        pump()
        driver.mounted = false
        pump()

        XCTAssertEqual(recorder.values, [true, false])
    }

    func test_fieldFocusReport_pageDisappearsWithoutFocus_saysNothing() {
        let driver = FocusDriver()
        let recorder = FocusRecorder()
        render(FocusHarness(driver: driver, recorder: recorder))

        driver.mounted = false
        pump()

        XCTAssertEqual(recorder.values, [])
    }

    private final class FocusDriver: ObservableObject {
        @Published var focused = false
        @Published var mounted = true
    }

    private final class FocusRecorder {
        var values: [Bool] = []
    }

    /// Le panneau tel que la barre le monte (`ComposerPanelPageRequests`) : on lit ce qu'il RÉPOND, pas l'appel.
    private struct FocusHarness: View {
        @ObservedObject var driver: FocusDriver
        let recorder: FocusRecorder
        @State private var detent = ComposerPanelDetent.medium
        @State private var fieldFocused = false

        var body: some View {
            ZStack {
                Color.clear
                if driver.mounted { Color.clear.modifier(ComposerPanelFieldFocusReport(focused: driver.focused)) }
            }
            .modifier(ComposerPanelPageRequests(fieldFocused: $fieldFocused, detent: $detent, reduceMotion: true))
            .adaptiveOnChange(of: fieldFocused) { _, value in recorder.values.append(value) }
        }
    }

    private func pump() {
        for _ in 0..<6 {
            window?.layoutIfNeeded()
            RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        }
    }

    func test_chips_onlyTheTypesFilter_settingsIsAnAction() {
        XCTAssertTrue(KernelHomeChip.scrolling.allSatisfy(\.filters))
        XCTAssertFalse(KernelHomeChip.settings.filters)
    }

    // MARK: - L'assistant tient dans le panneau (N1a–N2c)

    func test_setupPanelNeed_welcome_leavesThePanelWhereItIs() {
        XCTAssertNil(KernelSetupView.panelNeed(stepNumber: nil))
    }

    func test_setupPanelNeed_numberedStep_raisesThePanelToItsLargeHeight() {
        for step in 1...5 {
            XCTAssertEqual(KernelSetupView.panelNeed(stepNumber: step), .large, "étape \(step)")
        }
    }

    // MARK: - N3 : un code faux ne répète pas deux fois la même ligne

    func test_warning_afterAWrongCode_saysWrongWithoutRepeatingTheRemainingLine() throws {
        let next = Self.lockInfo(failures: 1)
        let line = try XCTUnwrap(KernelUnlockView.remaining(next))

        let warning = try XCTUnwrap(KernelUnlockView.warning(for: .wrong(next)))

        XCTAssertNotEqual(warning, line, "l'alerte répète le sous-titre")
        XCTAssertFalse(warning.contains("\(next.attemptsBeforeNextConsequence)"), "l'alerte compte encore les essais : \(warning)")
    }

    func test_warning_afterAnError_showsTheServerMessage_andPauseLeavesItAlone() {
        XCTAssertEqual(KernelUnlockView.warning(for: .error("Réseau indisponible")), "Réseau indisponible")
        XCTAssertNil(KernelUnlockView.warning(for: .paused(Date())))
        XCTAssertNil(KernelUnlockView.warning(for: .opened))
    }

    /// N3 : un échec, puis une relecture de l'état qui échoue — le sous-titre
    /// dit toujours les essais restants rendus par l'échec.
    func test_lockLine_afterAWrongCodeWhenTheHostDidNotReread_isTheFailureAnswer() throws {
        let next = Self.lockInfo(failures: 1)
        let staleHost = Self.lockInfo(failures: 0)

        let line = KernelUnlockView.lockLine(host: staleHost, lastFailure: KernelUnlockView.failure(after: .wrong(next)))

        XCTAssertEqual(line, next)
        XCTAssertNotNil(KernelUnlockView.remaining(line))
    }

    func test_lockLine_withoutAFailureAnswer_isTheHost() {
        let host = Self.lockInfo(failures: 2)
        XCTAssertEqual(KernelUnlockView.lockLine(host: host, lastFailure: nil), host)
    }

    // MARK: - N3 / N5 rendus : ce que l'écran dit après un code faux

    /// Un code faux, puis une relecture de l'état qui échoue (réseau) : l'alerte
    /// dit le code faux, le sous-titre garde les essais rendus par l'échec.
    func test_unlockView_wrongCodeThenStatusReadFails_showsWrongAndTheRemainingAttempts() async throws {
        let (model, service) = try await Self.lockedModel()
        await service.rejectNextUnlock(with: try Self.unlockFailure(failures: 1, before: 2, nextFailureDestroys: false))
        await service.hold(.unlockFinish)
        let screen = RenderedScreen(UnlockHarness(model: model), hostSafeArea: false)
        defer { screen.dismount() }

        try await Self.typeCode(on: screen)
        await service.loseTheStatusOnceTheCodeHasLeft()

        let wrong = try XCTUnwrap(KernelUnlockView.warning(for: .wrong(Self.lockInfo(failures: 1))))
        let remaining = try XCTUnwrap(KernelUnlockView.remaining(Self.served(failures: 1, before: 2)))
        let shown = await Self.waitUntil { screen.says(wrong) && screen.says(remaining) }
        XCTAssertTrue(shown, "après un code faux, l'écran dit : \(screen.labels)")
    }

    /// N5 : l'échec annonce que le prochain détruit, la relecture échoue —
    /// le dernier avertissement paraît quand même, avant tout nouvel essai.
    func test_unlockView_failureSaysNextDestroysButHostIsStale_showsTheFinalWarning() async throws {
        let (model, service) = try await Self.lockedModel()
        XCTAssertFalse(model.lockInfo.nextFailureDestroys)
        await service.rejectNextUnlock(with: try Self.unlockFailure(failures: 9, before: 1, nextFailureDestroys: true))
        await service.hold(.unlockFinish)
        let screen = RenderedScreen(UnlockHarness(model: model), hostSafeArea: false)
        defer { screen.dismount() }

        try await Self.typeCode(on: screen)
        await service.loseTheStatusOnceTheCodeHasLeft()

        let warned = await Self.waitUntil { screen.node(KernelFinalWarningView.identifier) != nil }
        XCTAssertTrue(warned, "le dernier avertissement manque : \(screen.identifiers)")
    }

    /// Une relecture qui aboutit fait foi, même revenue au même état que l'hôte
    /// (compteur remis à zéro ailleurs) : l'ancien échec ne s'affiche plus.
    func test_unlockView_afterAFailure_aSuccessfulReread_dropsTheStaleRemainingLine() async throws {
        let (model, service) = try await Self.lockedModel()
        await service.rejectNextUnlock(with: try Self.unlockFailure(failures: 1, before: 2, nextFailureDestroys: false))
        await service.hold(.unlockFinish)
        let screen = RenderedScreen(UnlockHarness(model: model), hostSafeArea: false)
        defer { screen.dismount() }
        try await Self.typeCode(on: screen)
        await service.loseTheStatusOnceTheCodeHasLeft()
        let remaining = try XCTUnwrap(KernelUnlockView.remaining(Self.served(failures: 1, before: 2)))
        let failed = await Self.waitUntil { screen.says(remaining) }
        XCTAssertTrue(failed)

        await service.failStatusReads(false)
        await model.refresh()

        let dropped = await Self.waitUntil { !screen.says(remaining) }
        XCTAssertTrue(dropped, "l'échec périmé reste affiché : \(screen.labels)")
    }

    private struct UnlockHarness: View {
        @ObservedObject var model: KernelVaultModel

        var body: some View {
            KernelUnlockView(model: model, info: model.lockInfo, onCancel: {})
        }
    }

    private static func lockedModel() async throws -> (KernelVaultModel, MockKernelService) {
        let service = MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3))
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(), backgroundTasks: RecordingBackgroundTasks())
        await model.refresh()
        return (model, service)
    }

    private static func typeCode(on screen: RenderedScreen) async throws {
        for digit in ["1", "2", "3", "4", "5", "6"] {
            XCTAssertTrue(screen.activate(labeled: digit), "touche \(digit) introuvable : \(screen.labels)")
            try await Task.sleep(for: .milliseconds(60))
        }
    }

    private static func waitUntil(_ timeout: TimeInterval = 5, _ condition: () -> Bool) async -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if condition() { return true }
            try? await Task.sleep(for: .milliseconds(50))
        }
        return condition()
    }

    /// La ligne que le modèle sert pour un échec rendu par le serveur.
    private static func served(failures: Int, before: Int) -> KernelLockInfo {
        let plan = KernelAttemptPolicy.attemptsBeforeNextConsequence(failures: failures)
        return KernelLockInfo(failures: failures, attemptsBeforeNextConsequence: before,
                              nextConsequenceIsDestroy: plan.consequence == .destroy, nextPause: plan.lockFor,
                              nextFailureDestroys: false)
    }

    private static func unlockFailure(failures: Int, before: Int, nextFailureDestroys: Bool) throws -> KernelUnlockFailure {
        let json = """
        {"consecutiveFailures":\(failures),"destroyed":false,"attemptsBeforeNextConsequence":\(before),"nextFailureDestroys":\(nextFailureDestroys)}
        """
        return try decoder.decode(KernelUnlockFailure.self, from: Data(json.utf8))
    }

    private static func lockInfo(failures: Int) -> KernelLockInfo {
        KernelLockInfo(failures: failures, attemptsBeforeNextConsequence: 3 - failures, nextConsequenceIsDestroy: false,
                       nextPause: 3600, nextFailureDestroys: false)
    }

    // MARK: - Fabriques

    private static let decoder = MeeshyCoders.decoder(.api)
}
