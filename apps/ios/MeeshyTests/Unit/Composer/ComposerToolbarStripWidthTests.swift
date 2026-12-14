import XCTest
import SwiftUI
import MeeshyUI
@testable import Meeshy

/// #7997 — en Dynamic Type XXXL, la barre d'outils du composer (protections,
/// effets, tonalité, pastille de langue) demandait 493 pt sur un iPhone de
/// 402 pt. Un `HStack` dont les enfants ne se compressent pas rend une largeur
/// PLUS GRANDE que celle qu'on lui propose, et chaque parent non borné la
/// reprend : tout l'écran de conversation était mis en page sur 493 pt puis
/// recentré (bouton joindre à x = −53, ❤️ à x = 419).
///
/// Le témoin mesure la bande par `sizeThatFits` à la largeur de l'appareil :
/// quelle que soit la largeur de son contenu, elle ne doit jamais en rendre
/// davantage.
@MainActor
final class ComposerToolbarStripWidthTests: XCTestCase {

    private let deviceWidth: CGFloat = 402

    private func measuredWidth<V: View>(_ view: V) -> CGFloat {
        let host = UIHostingController(rootView: view)
        return host.sizeThatFits(in: CGSize(width: deviceWidth, height: .greatestFiniteMagnitude)).width
    }

    private func strip(leadingWidth: CGFloat) -> some View {
        ComposerToolbarStrip {
            Color.red.frame(width: leadingWidth, height: 30)
        } pinned: {
            Text("🇫🇷 FR").fixedSize()
        } trailing: {
            Text("480/500")
        }
    }

    /// Fusible : le harnais VOIT un débordement. Sans lui, une mesure qui
    /// rendrait toujours la largeur proposée passerait pour une preuve.
    func test_harness_seesAnUnboundedRowOverflow() {
        let row = HStack(spacing: 6) {
            Color.red.frame(width: 600, height: 30)
            Spacer()
        }
        XCTAssertGreaterThan(measuredWidth(row), deviceWidth)
    }

    func test_strip_widerContent_neverExceedsTheProposedWidth() {
        XCTAssertLessThanOrEqual(measuredWidth(strip(leadingWidth: 600)), deviceWidth)
    }

    func test_strip_narrowContent_stillFillsTheRow() {
        XCTAssertEqual(measuredWidth(strip(leadingWidth: 120)), deviceWidth, accuracy: 0.5)
    }

    /// La barre réelle passe par la bande — sinon le témoin ci-dessus
    /// garderait un composant que personne n'utilise.
    func test_topToolbar_isBuiltOnTheStrip() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Components/UniversalComposerBar+Toolbar.swift")
        let code = AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
        guard let start = code.range(of: "var topToolbar: some View {") else {
            return XCTFail("topToolbar introuvable")
        }
        let body = code[start.upperBound...].prefix(200)
        XCTAssertTrue(body.contains("ComposerToolbarStrip"),
                      "topToolbar doit être posé dans ComposerToolbarStrip (#7997)")
    }
}

/// #9082 — directive porteur 2026-10-02 : la caméra se pose à l'angle droit du
/// verre, juste avant le ⌄ ; le sticker prend la place de l'indicateur de
/// tonalité. Chaque porte n'existe que si l'hôte sait l'ouvrir (loi 4).
final class ComposerGlassDoorsTests: XCTestCase {

    func test_trailing_cameraSitsJustBeforeTheFold() {
        XCTAssertEqual(ComposerGlassDoors.trailing(offersCamera: true, offersFold: true), [.camera, .fold])
    }

    func test_trailing_withoutCameraHost_keepsOnlyTheFold() {
        XCTAssertEqual(ComposerGlassDoors.trailing(offersCamera: false, offersFold: true), [.fold])
        XCTAssertEqual(ComposerGlassDoors.trailing(offersCamera: true, offersFold: false), [.camera])
        XCTAssertEqual(ComposerGlassDoors.trailing(offersCamera: false, offersFold: false), [])
    }

    /// #22113 (loi 3 de la vue cible, défaut tracé dans #21964) : la porte
    /// photothèque quitte l'angle du verre ; l'appui long sur la caméra
    /// l'ouvre. L'angle ne connaît plus que la caméra et le repli.
    func test_trailing_hasNoLibraryDoor_onlyCameraAndFold() {
        XCTAssertEqual(ComposerGlassDoors.TrailingDoor.allCases, [.camera, .fold])
    }

    /// L'appui long sur la caméra ouvre la photothèque, et VoiceOver l'a en
    /// action nommée (loi 1 : un raccourci n'est jamais le seul chemin).
    func test_cameraDoor_longPressOpensTheLibrary_withANamedAction() throws {
        let toolbar = AppSourceGuard.stripComments(try String(
            contentsOf: URL(fileURLWithPath: #filePath)
                .deletingLastPathComponent().deletingLastPathComponent()
                .deletingLastPathComponent().deletingLastPathComponent()
                .appendingPathComponent("Meeshy/Features/Main/Components/UniversalComposerBar+Toolbar.swift"),
            encoding: .utf8))
        XCTAssertFalse(toolbar.contains("case .library:"), "La bande ne rend plus de porte photothèque.")
        XCTAssertTrue(toolbar.contains("ComposerCameraDoorButton("), "La caméra est une porte à deux gestes.")
        XCTAssertTrue(toolbar.contains("onLongPress: onPhotoLibrary"), "L'appui long sur la caméra ouvre la photothèque.")
        XCTAssertTrue(toolbar.contains("\"composer.a11y.openFullLibrary\""), "VoiceOver a l'action « Ouvrir la photothèque ».")
        XCTAssertTrue(toolbar.contains(".accessibilityAction(named:"), "L'appui long existe en action nommée.")
    }

    /// Un appui long qui a ouvert la photothèque n'ouvre pas AUSSI la caméra
    /// au relâcher (relevé en recette : 1,2 s ouvrait la caméra).
    func test_cameraPress_releaseAfterLongPress_doesNotOpenTheCamera() {
        XCTAssertFalse(ComposerCameraPress.tapOpensCamera(longPressFired: true))
        XCTAssertTrue(ComposerCameraPress.tapOpensCamera(longPressFired: false))
    }

    /// La loi ne protège que si le toucher la CONSULTE : sans ce garde, la
    /// retirer de `tap()` rendrait la caméra au relâcher d'un appui long sans
    /// qu'aucun témoin ne rougisse.
    func test_cameraDoorTap_consultsTheReleaseLaw_beforeOpeningTheCamera() throws {
        let toolbar = AppSourceGuard.stripComments(try String(
            contentsOf: URL(fileURLWithPath: #filePath)
                .deletingLastPathComponent().deletingLastPathComponent()
                .deletingLastPathComponent().deletingLastPathComponent()
                .appendingPathComponent("Meeshy/Features/Main/Components/UniversalComposerBar+Toolbar.swift"),
            encoding: .utf8))
        guard let door = toolbar.range(of: "struct ComposerCameraDoorButton: View {"),
              let start = toolbar.range(of: "private func tap() {", range: door.upperBound..<toolbar.endIndex),
              let end = toolbar.range(of: "private func fireLongPress(", range: start.upperBound..<toolbar.endIndex) else {
            return XCTFail("ComposerCameraDoorButton.tap() introuvable")
        }
        let body = String(toolbar[start.upperBound..<end.lowerBound])
        guard let law = body.range(of: "guard ComposerCameraPress.tapOpensCamera(longPressFired: longPressFired) else {"),
              let open = body.range(of: "onCamera()") else {
            return XCTFail("tap() doit garder l'ouverture de la caméra par ComposerCameraPress.tapOpensCamera — corps : \(body)")
        }
        XCTAssertLessThan(law.lowerBound, open.lowerBound, "La loi se consulte AVANT d'ouvrir la caméra.")
    }

    /// Loi 1 : le sticker a son onglet dans le tiroir du (+) ; la rangée n'en
    /// garde la porte que pour un hôte qui n'a pas d'onglet.
    func test_stickerDoor_drawerServesStickers_rowHasNoDoor() {
        XCTAssertFalse(ComposerGlassDoors.offersStickerDoor(opensSheet: true, drawerServesStickers: true))
        XCTAssertTrue(ComposerGlassDoors.offersStickerDoor(opensSheet: true, drawerServesStickers: false))
        XCTAssertFalse(ComposerGlassDoors.offersStickerDoor(opensSheet: false, drawerServesStickers: false))
    }

    /// #23053 : « le tiroir sert les stickers » se lit sur l'onglet SERVI. Un tiroir
    /// confié par l'environnement, que la graine de l'hôte n'offre pas, n'a pas
    /// d'onglet : la rangée en garde la porte, sinon le sticker n'a plus de chemin.
    func test_stickerDoor_readsTheServedTab_notTheInjectedDrawer() throws {
        let toolbar = try source("UniversalComposerBar+Toolbar.swift")
        XCTAssertTrue(toolbar.contains("drawerServesStickers: resolvedShowAttachment && drawerOffer.sticker"),
                      "La porte sticker doit lire l'onglet que la graine et les portes servent.")
        XCTAssertFalse(toolbar.contains("drawerServesStickers: resolvedShowAttachment && resolvedStickerDrawer != nil"),
                       "Un tiroir injecté sans onglet cachait la porte sticker de la barre.")
    }

    func test_toolbar_stickerReplacesTheMoodIndicator() throws {
        let toolbar = try String(
            contentsOf: URL(fileURLWithPath: #filePath)
                .deletingLastPathComponent().deletingLastPathComponent()
                .deletingLastPathComponent().deletingLastPathComponent()
                .appendingPathComponent("Meeshy/Features/Main/Components/UniversalComposerBar+Toolbar.swift"),
            encoding: .utf8)
        XCTAssertFalse(toolbar.contains("textAnalyzer.sentiment"), "L'indicateur d'humeur quitte la barre d'outils.")
        XCTAssertTrue(toolbar.contains("resolvedOnStickerPicker"), "Le sticker ouvre le sélecteur de stickers.")
        XCTAssertTrue(toolbar.contains("ComposerGlassDoors.offersStickerDoor("), "La porte sticker consulte la loi 1.")
        XCTAssertTrue(toolbar.contains("ComposerGlassDoors.trailing("), "L'angle droit consulte la loi.")
    }
    private func source(_ name: String) throws -> String {
        try String(
            contentsOf: URL(fileURLWithPath: #filePath)
                .deletingLastPathComponent().deletingLastPathComponent()
                .deletingLastPathComponent().deletingLastPathComponent()
                .appendingPathComponent("Meeshy/Features/Main/Components/\(name)"),
            encoding: .utf8)
    }

    func test_glassDoors_glyphWeight_isRegular() {
        XCTAssertEqual(ComposerGlassDoors.glyphWeight, .regular)
    }

    func test_toolbar_doorsDrawWithTheSharedGlyphWeight() throws {
        let toolbar = try source("UniversalComposerBar+Toolbar.swift")
        XCTAssertTrue(toolbar.contains(".font(.callout.weight(ComposerGlassDoors.glyphWeight))"), "Les portes de verre prennent le trait des icônes de gauche.")
        XCTAssertFalse(toolbar.contains(".font(.callout.weight(.semibold))"), "Plus de trait semibold sur les portes de verre.")
    }

    /// #22111 : le tiroir du (+) lit la loi de ses onglets ; la caméra n'y a
    /// plus d'onglet ni de tuile (loi 3 : elle vit à l'angle de la plaque).
    /// #22110 : un choix garde le tiroir ouvert. #22112 : l'onglet Stickers
    /// monte la feuille unique du produit, l'onglet Emoji la grille du kit ; le
    /// sticker choisi part vers l'hôte (zone d'attachement), l'emoji dans le
    /// champ, et aucun des deux ne referme le tiroir.
    func test_attachCarousel_servesCameraAndStickerThroughTheGlassDoors() throws {
        let bar = try source("UniversalComposerBar+Attachments.swift")
        let panel = try source("ComposerAddPanelView.swift")
        let attachments = bar + panel
        let toolbar = try source("UniversalComposerBar+Toolbar.swift")
        XCTAssertTrue(panel.contains("ComposerDrawerTabs.tabs(offer: seed.offer.served(by: wired))"),
                      "Le (+) lit la loi des onglets, croisée avec la graine de l'hôte (#22700).")
        XCTAssertTrue(panel.contains("MeeshyAddPanel("), "Le (+) déplie le panneau d'ajout du kit (K56, #22444).")
        XCTAssertTrue(bar.contains("ComposerAddPanelView("), "La barre monte le composant unique (#22700).")
        XCTAssertFalse(attachments.contains("plusTiles"), "Plus d'onglet Plus : chaque tuile est devenue un onglet (loi 2).")
        XCTAssertTrue(attachments.contains("sticker: resolvedStickerDrawer != nil"), "L'onglet Stickers suit la destination de l'hôte.")
        XCTAssertTrue(attachments.contains("emoji: showEmoji,"), "L'onglet Emoji suit la seule bascule emoji de la barre.")
        XCTAssertFalse(attachments.contains("case .camera:"), "Plus de tuile Caméra : la porte de l'angle suffit (loi 1).")
        XCTAssertFalse(attachments.contains("case .voice:"), "Plus de tuile Vocal : le micro du champ suffit (loi 1).")
        XCTAssertFalse(attachments.contains("case .sticker:"), "Plus de tuile Sticker : l'onglet suffit (loi 1).")
        XCTAssertFalse(attachments.contains("onRequestTextEmoji"), "Plus de panneau emoji de l'hôte : l'onglet suffit (loi 1).")
        XCTAssertTrue(attachments.contains("ComposerDrawerStickerPage("), "L'onglet Stickers monte la page du tiroir (#22112).")
        XCTAssertTrue(attachments.contains("ComposerDrawerEmojiPage("), "L'onglet Emoji monte la page du tiroir (#22112).")
        XCTAssertTrue(toolbar.contains("if let openCamera = resolvedOnCamera"), "La porte Caméra de la barre reste.")
        XCTAssertTrue(toolbar.contains("let openStickers = resolvedOnStickerPicker"), "La porte Sticker reste pour un hôte sans onglet.")
    }
}

/// #9254 — **la langue d'écriture se lit ENTIÈRE dans la barre du composeur**,
/// sur un iPhone de 402 pt comme sur un iPhone SE (375 pt).
///
/// Le web a mesuré, à 390 px, une pastille de langue dont on ne voyait que
/// 30 px sur 72 : dernière de la bande d'outils DÉFILANTE, elle passait sous
/// les portes de droite sans que rien ne signale le défilement (#9251, D-164).
/// iOS posait la même pastille au même rang — en dernier dans
/// `ComposerToolbarStrip`.
///
/// Depuis la recette 2 (loi 10, écrans 1, 4, 10 et 11 de la barre), la pastille
/// vit DANS le champ, juste après (@) : elle ne partage plus la rangée d'outils.
///
/// Le témoin monte la VRAIE barre, câblée comme la conversation (photothèque,
/// caméra, sticker), dans une fenêtre réelle, et lit ce que VoiceOver lit : le
/// cadre de la pastille et celui du champ. Deux mesures font la propriété :
/// - la pastille est DANS le champ et dans l'écran — rien ne la recouvre ;
/// - elle a la MÊME largeur qu'à 1 024 pt, où tout tient — rien ne la rogne.
///
/// Les protections ACTIVES (flou, vue unique) allongent leurs capsules d'un
/// libellé : c'est l'état où la rangée déborde le plus, et le cas d'usage
/// nominal d'un message protégé.
@MainActor
final class ComposerLanguagePillReachTests: XCTestCase {

    private var screens: [RenderedScreen] = []

    override func tearDown() async throws {
        screens.forEach { $0.dismount() }
        screens = []
        try await super.tearDown()
    }

    private static var pillLabel: String {
        String(localized: "a11y.composer.language", defaultValue: "Langue du message", bundle: .main)
    }

    private static var fieldLabel: String {
        String(localized: "a11y.composer.textField", defaultValue: "Champ de message", bundle: .main)
    }

    private static var photosLabel: String {
        String(localized: "composer.attach.photo", defaultValue: "Photos", bundle: .main)
    }

    private static var cameraLabel: String {
        String(localized: "composer.attach.camera", defaultValue: "Caméra", bundle: .main)
    }

    private static var stickerLabel: String {
        String(localized: "composer.attach.sticker", defaultValue: "Sticker", bundle: .main)
    }

    private struct Harness: View {
        let width: CGFloat
        let protectionsActive: Bool
        var servesStickerTab = false
        var hidesAttachment = false

        var body: some View {
            VStack {
                Spacer()
                UniversalComposerBar(
                    style: .light,
                    mode: .message,
                    forceHideAttachment: hidesAttachment,
                    selectedLanguage: "fr",
                    onStartRecording: {},
                    onStopRecordingToAttachment: {},
                    onSendRecording: {},
                    onCancelRecording: {},
                    externalIsRecording: false,
                    externalRecordingDuration: 0,
                    addPanelSeed: .open,
                    onPhotoLibrary: {},
                    onCamera: {},
                    onRequestStickerPicker: {},
                    stickerDrawer: servesStickerTab ? StickerSheetDestination(diesCut: true, onChoice: { _ in }) : nil,
                    isBlurEnabled: .constant(protectionsActive),
                    isViewOnceEnabled: .constant(protectionsActive)
                )
            }
            .frame(width: width, height: 874)
        }
    }

    private struct Reach {
        let pill: CGRect
        let field: CGRect
        let text: CGRect
    }

    private func measure(width: CGFloat, protectionsActive: Bool) throws -> Reach {
        let screen = RenderedScreen(Harness(width: width, protectionsActive: protectionsActive),
                                    size: CGSize(width: width, height: 874))
        screens.append(screen)
        let pill = try XCTUnwrap(posed(Self.pillLabel, in: screen),
                                 "Pastille de langue introuvable à \(width) pt — libellés : \(screen.labels)")
        let text = try XCTUnwrap(posed(Self.fieldLabel, in: screen),
                                 "Champ introuvable à \(width) pt — libellés : \(screen.labels)")
        // La CAPSULE réelle, mesurée sur le verre lui-même — jamais déduite du texte et d'une marge supposée.
        let field = try XCTUnwrap(screen.frame(of: ComposerFieldCapsule.accessibilityID, borne: 10),
                                  "Capsule du champ introuvable à \(width) pt — identifiants : \(screen.identifiers)")
        return Reach(pill: pill, field: field, text: text)
    }

    /// Le cadre ANNONCÉ du premier nœud posé sous ce libellé, attendu jusqu'à
    /// ce que SwiftUI l'ait posé — une barre fraîchement montée s'anime.
    private func posed(_ label: String, in screen: RenderedScreen, borne: TimeInterval = 10) -> CGRect? {
        let deadline = Date().addingTimeInterval(borne)
        while Date() < deadline {
            if let frame = screen.frame(labeledPrefix: label) { return frame }
            RunLoop.current.run(until: Date().addingTimeInterval(0.05))
        }
        return screen.frame(labeledPrefix: label)
    }

    private func assertPillReadsWhole(width: CGFloat, protectionsActive: Bool,
                                      file: StaticString = #filePath, line: UInt = #line) throws {
        let wide = try measure(width: 1024, protectionsActive: protectionsActive)
        let reach = try measure(width: width, protectionsActive: protectionsActive)
        let state = protectionsActive ? "flou + vue unique actifs" : "aucune protection"
        let figures = """
        \(Int(width)) pt (\(state)) : pastille x \(reach.pill.minX)→\(reach.pill.maxX) \
        (largeur \(reach.pill.width), entière \(wide.pill.width)), champ x \(reach.field.minX)→\(reach.field.maxX) y \(reach.field.minY)→\(reach.field.maxY), pastille y \(reach.pill.minY)→\(reach.pill.maxY)
        """
        print("MESURE #9254 — \(figures)")

        XCTAssertGreaterThanOrEqual(reach.pill.minX, 0, "La pastille sort de l'écran — \(figures)",
                                    file: file, line: line)
        XCTAssertLessThanOrEqual(reach.pill.maxX, reach.field.maxX + 0.5,
                                 "La pastille déborde du champ — \(figures)", file: file, line: line)
        XCTAssertGreaterThanOrEqual(reach.pill.minX, reach.field.minX - 0.5,
                                    "La pastille sort du champ par la gauche — \(figures)", file: file, line: line)
        XCTAssertTrue((reach.field.minY...reach.field.maxY).contains(reach.pill.midY),
                      "La pastille vit DANS le champ (loi 10), pas sur la rangée d'outils — \(figures)",
                      file: file, line: line)
        XCTAssertEqual(reach.pill.width, wide.pill.width, accuracy: 0.5,
                       "La pastille est rognée — \(figures)", file: file, line: line)
        XCTAssertGreaterThanOrEqual(reach.pill.minX, reach.text.maxX - 0.5,
                                    "Le texte passe SOUS la pastille : rien ne doit la recouvrir — \(figures), texte x \(reach.text.minX)→\(reach.text.maxX)",
                                    file: file, line: line)
        XCTAssertGreaterThanOrEqual(reach.pill.height, MeeshyControlSize.tapTarget - 0.5,
                                    "La pastille est sous la cible de 44 pt — \(figures)", file: file, line: line)
    }

    func test_pill_readsWhole_at402() throws {
        try assertPillReadsWhole(width: 402, protectionsActive: false)
    }

    func test_pill_readsWhole_at375() throws {
        try assertPillReadsWhole(width: 375, protectionsActive: false)
    }

    func test_pill_readsWhole_at402_withProtectionsActive() throws {
        try assertPillReadsWhole(width: 402, protectionsActive: true)
    }

    func test_pill_readsWhole_at375_withProtectionsActive() throws {
        try assertPillReadsWhole(width: 375, protectionsActive: true)
    }

    /// #22113 — au repos, la rangée de la conversation est celle de
    /// `vues/Main.png` : ni porte Photos (l'appui long sur la caméra l'ouvre),
    /// ni porte Sticker (l'onglet du tiroir la sert). La caméra est là.
    func test_conversationRow_atRest_hasNoPhotosNorStickerDoor() throws {
        let screen = RenderedScreen(Harness(width: 402, protectionsActive: false, servesStickerTab: true),
                                    size: CGSize(width: 402, height: 874))
        screens.append(screen)
        XCTAssertNotNil(posed(Self.cameraLabel, in: screen), "La caméra reste à l'angle — libellés : \(screen.labels)")
        XCTAssertFalse(screen.labels.contains(Self.photosLabel), "Plus de porte Photos — libellés : \(screen.labels)")
        XCTAssertFalse(screen.labels.contains(Self.stickerLabel), "Plus de porte Sticker — libellés : \(screen.labels)")
    }

    /// #22113, revue du lot : une porte ne disparaît parce qu'un AUTRE chemin
    /// existe que si cet autre chemin est atteignable sur l'hôte. L'aperçu de
    /// conversation (appui long sur une notification) cache le (+) mais confie
    /// une destination sticker : sans la porte de la rangée, le sticker n'y
    /// aurait plus aucun chemin.
    func test_rowWithoutTheDrawer_keepsTheStickerDoor_evenWhenAStickerTabIsServed() throws {
        let screen = RenderedScreen(Harness(width: 402, protectionsActive: false,
                                            servesStickerTab: true, hidesAttachment: true),
                                    size: CGSize(width: 402, height: 874))
        screens.append(screen)
        XCTAssertNotNil(posed(Self.stickerLabel, in: screen),
                        "Le (+) caché, la rangée garde la porte Sticker — libellés : \(screen.labels)")
    }
}

/// #9254 — la loi du fondu de débordement, jumelle de `useScrollsFurtherMark`
/// (web, D-164) : allumé tant qu'un outil reste au-delà du bord de fin, éteint
/// quand tout tient ou que la bande est défilée jusqu'au bout.
final class ComposerToolbarOverflowTests: XCTestCase {

    func test_fade_isOneTarget() {
        XCTAssertEqual(ComposerToolbarOverflow.fadeWidth, 44)
    }

    func test_scrollsFurther_whenToolsRunPastTheEdge() {
        XCTAssertTrue(ComposerToolbarOverflow.scrollsFurther(offset: 0, contentWidth: 250, viewportWidth: 180))
        XCTAssertTrue(ComposerToolbarOverflow.scrollsFurther(offset: 40, contentWidth: 250, viewportWidth: 180))
    }

    func test_scrollsFurther_offOnceScrolledToTheEnd() {
        XCTAssertFalse(ComposerToolbarOverflow.scrollsFurther(offset: 70, contentWidth: 250, viewportWidth: 180))
    }

    /// Une convention de signe miroir (arabe, hébreu) ne rallume pas le fondu
    /// au bout de la bande.
    func test_scrollsFurther_readsTheOffsetMagnitude() {
        XCTAssertFalse(ComposerToolbarOverflow.scrollsFurther(offset: -70, contentWidth: 250, viewportWidth: 180))
    }

    func test_scrollsFurther_offWhenEverythingFits() {
        XCTAssertFalse(ComposerToolbarOverflow.scrollsFurther(offset: 0, contentWidth: 150, viewportWidth: 180))
    }

    func test_scrollsFurther_offBeforeTheViewportIsMeasured() {
        XCTAssertFalse(ComposerToolbarOverflow.scrollsFurther(offset: 0, contentWidth: 250, viewportWidth: 0))
    }
}

/// #10366 — directive porteur 2026-10-12 : la pastille de langue montre
/// « 🇫🇷 FR » sur une ligne, sans chevron ; le toucher ouvre le menu.
///
/// La référence est la pastille d'avant #9954 (« 🇫🇷 FR ⌄ »), mesurée par le
/// même harnais : la nouvelle a sa HAUTEUR à toute taille de texte, et perd la
/// largeur du chevron.
@MainActor
final class ComposerLanguagePillLabelTests: XCTestCase {

    private static let textSizes: [DynamicTypeSize] = [.small, .large, .xxxLarge, .accessibility3]

    private func measured<V: View>(_ view: V, textSize: DynamicTypeSize) -> CGSize {
        let host = UIHostingController(rootView: view.environment(\.dynamicTypeSize, textSize))
        return host.sizeThatFits(in: CGSize(width: 1024, height: 1024))
    }

    private func labelWithChevron(flag: String, code: String) -> some View {
        HStack(spacing: MeeshySpacing.xxs) {
            Text(flag)
                .font(.caption)
            Text(code.uppercased())
                .font(.caption2).fontWeight(.semibold)
            Image(systemName: "chevron.down")
                .font(.caption2.weight(.bold))
        }
        .fixedSize()
        .padding(.horizontal, MeeshySpacing.sm)
        .padding(.vertical, MeeshySpacing.xs)
    }

    private func sourceOf(_ relative: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent(relative)
        return AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
    }

    func test_pill_keepsTheHeightOfTheLineLabel_atEveryTextSize() {
        for option in LanguageOption.defaults {
            for textSize in Self.textSizes {
                let pill = measured(ComposerLanguagePillLabel(flag: option.flag, code: option.code), textSize: textSize)
                let before = measured(labelWithChevron(flag: option.flag, code: option.code), textSize: textSize)
                XCTAssertEqual(pill.height, before.height, accuracy: 0.5,
                               "\(option.code) en \(textSize) : la pastille passe de \(before.height) à \(pill.height) pt")
            }
        }
    }

    func test_pill_losesTheWidthOfTheChevron() {
        for option in LanguageOption.defaults {
            let pill = measured(ComposerLanguagePillLabel(flag: option.flag, code: option.code), textSize: .large)
            let before = measured(labelWithChevron(flag: option.flag, code: option.code), textSize: .large)
            XCTAssertLessThan(pill.width, before.width - 4,
                              "\(option.code) : la pastille garde la place d'un chevron (\(before.width) → \(pill.width) pt)")
        }
    }

    func test_pill_drawsFlagAndCodeOnOneLine_withoutChevron() throws {
        let code = try sourceOf("Meeshy/Features/Main/Components/UniversalComposerBar+Toolbar.swift")
        guard let start = code.range(of: "struct ComposerLanguagePillLabel: View {") else {
            return XCTFail("ComposerLanguagePillLabel introuvable")
        }
        let body = code[start.upperBound...].prefix(700)
        XCTAssertFalse(body.contains("chevron"), "La pastille n'annonce pas son menu par un ⌄ (#10366).")
        XCTAssertTrue(body.contains("HStack"), "Drapeau et code sur une ligne (#10366).")
        XCTAssertTrue(body.contains("code.uppercased()"), "Le code se lit en majuscules.")
    }

    func test_toolbar_opensTheLanguageMenuOnTouch() throws {
        let toolbar = try sourceOf("Meeshy/Features/Main/Components/UniversalComposerBar+Toolbar.swift")
        XCTAssertTrue(toolbar.contains("ComposerLanguageMenu(options: availableLanguages, current: currentLangOption"),
                      "La barre monte la pastille de langue avec la langue courante.")
        let code = try sourceOf("Meeshy/Features/Main/Components/ComposerLanguageMenu.swift")
        guard let start = code.range(of: "struct ComposerLanguageMenu: View {") else {
            return XCTFail("ComposerLanguageMenu introuvable")
        }
        let body = code[start.upperBound...].prefix(1400)
        XCTAssertTrue(body.contains("return Menu {"),
                      "Le toucher ouvre directement le menu des langues (Menu natif, #10366).")
        XCTAssertTrue(body.contains("ComposerLanguagePillLabel(flag: current.flag, code: current.code, showsFlag: false)"),
                      "Dans le champ, la pastille ne pose que son code (#23181) ; VoiceOver en lit le nom.")
        XCTAssertTrue(body.contains(".accessibilityValue(current.name)"),
                      "VoiceOver lit le NOM de la langue, pas le code.")
    }
}

/// #9955 — directive porteur 2026-10-10 (corrigée) : dans la conversation, le
/// ⌄ est visible EN PERMANENCE tout à droite de la barre, sauf quand on écrit
/// ou qu'on enregistre ; le toucher réduit la barre à son bouton
/// « commentaire » — le MÊME repli que la story et les commentaires.
final class ConversationComposerFoldTests: XCTestCase {

    func test_fold_isOfferedOnTheExpandedBar_atRest() {
        XCTAssertTrue(ConversationComposerFold.offersFoldButton(presentation: .expanded, isComposing: false))
    }

    func test_fold_disappearsWhileComposing() {
        XCTAssertFalse(ConversationComposerFold.offersFoldButton(presentation: .expanded, isComposing: true))
    }

    func test_fold_isNotOfferedOnAFoldedBar() {
        XCTAssertFalse(ConversationComposerFold.offersFoldButton(presentation: .folded, isComposing: false))
    }

    func test_composing_isTypingOrRecording() {
        XCTAssertTrue(ConversationComposerFold.isComposing(isFocused: true, isRecording: false))
        XCTAssertTrue(ConversationComposerFold.isComposing(isFocused: false, isRecording: true))
        XCTAssertFalse(ConversationComposerFold.isComposing(isFocused: false, isRecording: false))
    }

    func test_aFocusRequest_reopensAFoldedBar() {
        XCTAssertTrue(ConversationComposerFold.reopens(userFolded: true, isComposing: true))
        XCTAssertFalse(ConversationComposerFold.reopens(userFolded: true, isComposing: false))
        XCTAssertFalse(ConversationComposerFold.reopens(userFolded: false, isComposing: true))
    }

    /// La conversation s'ouvre déployée, et une réponse en cours ne force pas
    /// l'ouverture : elle survit au repli.
    func test_bar_opensExpanded_andAReplyDoesNotBlockTheFold() {
        XCTAssertEqual(StoryComposerFold.presentation(userFolded: false, isReplying: false), .expanded)
        XCTAssertEqual(StoryComposerFold.presentation(userFolded: true, isReplying: false), .folded)
    }

    func test_fold_sitsAtTheVeryEndOfTheRow() {
        XCTAssertEqual(ComposerGlassDoors.trailing(offersCamera: true, offersFold: true).last, .fold)
    }

    private func source(_ relative: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent(relative)
        return AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
    }

    func test_conversation_mountsTheSharedFold() throws {
        let host = try source("Meeshy/Features/Main/Views/ConversationView+Composer.swift")
        let composer = try source("Meeshy/Features/Main/Views/ConversationLayers/ConversationComposerLayers.swift")
        XCTAssertTrue(composer.contains(".foldableConversationComposer("),
                      "La barre de la conversation se replie comme la story (#9955).")
        XCTAssertTrue(host.contains("isFocusedOrRequested: isTyping || composerState.focusRequested"),
                      "Le ⌄ s'efface clavier levé, et une demande de focus rouvre la barre.")
        XCTAssertTrue(composer.contains("isRecording: isRecording"),
                      "Le ⌄ s'efface pendant l'enregistrement d'un vocal.")
    }

    /// Un seul mécanisme : le repli de la conversation EST celui des
    /// commentaires, dont le comportement ne change pas.
    func test_conversationFold_reusesTheCommentFold_unchanged() throws {
        let fold = try source("Meeshy/Features/Main/Components/CommentComposerFold.swift")
        XCTAssertTrue(fold.contains("modifier(CommentComposerFoldModifier(isReplying: isReplying))"),
                      "Le repli des commentaires garde ses défauts (⌄ visible clavier levé).")
        XCTAssertTrue(fold.contains("var isComposing: Bool = false"))
        XCTAssertTrue(fold.contains("var wording: ComposerFoldWording = .comment"))
        XCTAssertTrue(fold.contains("wording: .conversation"))
        XCTAssertTrue(fold.contains("\"conversation.composer.fold\""), "Le ⌄ a son libellé VoiceOver.")
        XCTAssertTrue(fold.contains("\"conversation.composer.unfold\""), "Le bouton replié a son libellé VoiceOver.")
        XCTAssertTrue(fold.contains("\"story.composer.fold\""), "Les commentaires gardent leurs libellés.")
    }
}

/// #22113, revue du lot — **aucun outil qui défile ne passe sous la pastille
/// de langue**, mesuré sur l'écran RENDU et non sur le texte du source.
///
/// La rangée déborde (900 pt d'outils dans 320 pt) : on peint, on lit les
/// pixels du cadre de la pastille, et on lit la fenêtre défilante que UIKit
/// pose sous la bande. Une `UIScrollView` dont le cadre s'arrête avant la
/// pastille ne peut ni y peindre (elle rogne à ses bords) ni y recevoir un
/// toucher (`hitTest` ne descend jamais hors des bornes d'une vue).
@MainActor
final class ComposerToolbarScrollClipTests: XCTestCase {

    private static let width: CGFloat = 320
    private static let pillLabel = "probe.composer.pill"
    private var screens: [RenderedScreen] = []

    override func tearDown() async throws {
        screens.forEach { $0.dismount() }
        screens = []
        try await super.tearDown()
    }

    private struct OverflowingRow: View {
        var body: some View {
            VStack {
                Spacer()
                ComposerToolbarStrip {
                    Color.red.frame(width: 900, height: 30)
                } pinned: {
                    Color.white.frame(width: 60, height: 30)
                        .accessibilityElement()
                        .accessibilityLabel(ComposerToolbarScrollClipTests.pillLabel)
                } trailing: {
                    Color.white.frame(width: 44, height: 30)
                }
            }
            .frame(width: ComposerToolbarScrollClipTests.width, height: 200)
            .background(Color.white)
            .ignoresSafeArea()
        }
    }

    private func render<V: View>(_ view: V) -> RenderedScreen {
        let screen = RenderedScreen(view, size: CGSize(width: Self.width, height: 200), hostSafeArea: false)
        screens.append(screen)
        RunLoop.main.run(until: Date().addingTimeInterval(0.5))
        return screen
    }

    private func posed(_ label: String, in screen: RenderedScreen) -> CGRect? {
        let deadline = Date().addingTimeInterval(10)
        while Date() < deadline {
            if let frame = screen.frame(labeledPrefix: label) { return frame }
            RunLoop.current.run(until: Date().addingTimeInterval(0.05))
        }
        return screen.frame(labeledPrefix: label)
    }

    /// La part des pixels franchement rouges dans `rect` (en points d'écran).
    private func redShare(in rect: CGRect, of screen: RenderedScreen) throws -> Double {
        let format = UIGraphicsImageRendererFormat()
        format.preferredRange = .standard
        let root = screen.root
        let image = try XCTUnwrap(UIGraphicsImageRenderer(bounds: root.bounds, format: format).image { _ in
            root.drawHierarchy(in: root.bounds, afterScreenUpdates: true)
        }.cgImage)
        if let folder = ProcessInfo.processInfo.environment["MEESHY_CAPTURE_DIR"], !folder.isEmpty {
            try? UIImage(cgImage: image).pngData()?.write(
                to: URL(fileURLWithPath: folder).appendingPathComponent("composer-strip-overflow-320.png"))
        }
        let scale = CGFloat(image.width) / Self.width
        let pixels = rect.insetBy(dx: 2, dy: 2).applying(CGAffineTransform(scaleX: scale, y: scale)).integral
        let width = Int(pixels.width), height = Int(pixels.height)
        guard width > 0, height > 0 else { return 0 }
        var buffer = [UInt8](repeating: 0, count: width * height * 4)
        let drawn: Bool = buffer.withUnsafeMutableBytes { raw in
            guard let context = CGContext(data: raw.baseAddress, width: width, height: height, bitsPerComponent: 8,
                                          bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(),
                                          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
            context.draw(image, in: CGRect(x: -pixels.minX, y: pixels.maxY - CGFloat(image.height),
                                          width: CGFloat(image.width), height: CGFloat(image.height)))
            return true
        }
        XCTAssertTrue(drawn, "Contexte bitmap indisponible")
        let red = stride(from: 0, to: buffer.count, by: 4).filter { i in
            buffer[i] > 200 && buffer[i + 1] < 80 && buffer[i + 2] < 80
        }.count
        return Double(red) / Double(width * height)
    }

    /// Fusible : la sonde VOIT du rouge là où les outils sont peints. Sans
    /// lui, une capture blanche passerait pour une preuve.
    func test_probe_seesTheToolsPaintedLeftOfThePill() throws {
        let screen = render(OverflowingRow())
        let pill = try XCTUnwrap(posed(Self.pillLabel, in: screen), "libellés : \(screen.labels)")
        let beforeTheFade = pill.minX - 6 - ComposerToolbarOverflow.fadeWidth - 8
        let tools = CGRect(x: 4, y: pill.minY, width: max(beforeTheFade - 4, 1), height: pill.height)
        XCTAssertGreaterThan(try redShare(in: tools, of: screen), 0.9)
    }

    func test_overflowingTools_neverPaintUnderThePill() throws {
        let screen = render(OverflowingRow())
        let pill = try XCTUnwrap(posed(Self.pillLabel, in: screen), "libellés : \(screen.labels)")
        XCTAssertLessThanOrEqual(pill.maxX, Self.width, "La pastille reste dans l'écran — \(pill)")
        XCTAssertEqual(try redShare(in: pill, of: screen), 0, accuracy: 0.001,
                       "Un outil qui défile est peint sous la pastille — \(pill)")
    }

    func test_overflowingTools_scrollWindowEndsBeforeThePill_soNoTouchReachesItsTools() throws {
        let screen = render(OverflowingRow())
        let pill = try XCTUnwrap(posed(Self.pillLabel, in: screen), "libellés : \(screen.labels)")
        let scrollViews = Self.descendants(of: screen.root).compactMap { $0 as? UIScrollView }
        let window = try XCTUnwrap(scrollViews.first, "La bande qui déborde défile dans une UIScrollView")
        let frame = window.convert(window.bounds, to: nil)
        XCTAssertTrue(window.clipsToBounds, "La fenêtre défilante rogne à ses bords")
        XCTAssertLessThanOrEqual(frame.maxX, pill.minX + 0.5,
                                 "La fenêtre défilante (\(frame)) s'étend sous la pastille (\(pill))")
    }

    private static func descendants(of view: UIView) -> [UIView] {
        view.subviews + view.subviews.flatMap(descendants(of:))
    }
}
