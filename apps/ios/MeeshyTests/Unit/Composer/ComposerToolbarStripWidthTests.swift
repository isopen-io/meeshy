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

    /// Loi 1 : le sticker a son onglet dans le tiroir du (+) ; la rangée n'en
    /// garde la porte que pour un hôte qui n'a pas d'onglet.
    func test_stickerDoor_drawerServesStickers_rowHasNoDoor() {
        XCTAssertFalse(ComposerGlassDoors.offersStickerDoor(opensSheet: true, drawerServesStickers: true))
        XCTAssertTrue(ComposerGlassDoors.offersStickerDoor(opensSheet: true, drawerServesStickers: false))
        XCTAssertFalse(ComposerGlassDoors.offersStickerDoor(opensSheet: false, drawerServesStickers: false))
    }

    /// Aucun outil qui défile ne passe sous la pastille de langue : la
    /// fenêtre défilante coupe son dessin ET ses touchers à son bord.
    func test_scrollingTools_clipTheirContentAndTouches() throws {
        let toolbar = AppSourceGuard.stripComments(try String(
            contentsOf: URL(fileURLWithPath: #filePath)
                .deletingLastPathComponent().deletingLastPathComponent()
                .deletingLastPathComponent().deletingLastPathComponent()
                .appendingPathComponent("Meeshy/Features/Main/Components/UniversalComposerBar+Toolbar.swift"),
            encoding: .utf8))
        guard let start = toolbar.range(of: "private var scrollingTools: some View {"),
              let end = toolbar.range(of: "private func record(offset:", range: start.upperBound..<toolbar.endIndex) else {
            return XCTFail("scrollingTools introuvable")
        }
        let body = toolbar[start.upperBound..<end.lowerBound]
        XCTAssertTrue(body.contains(".clipped()"), "Le dessin s'arrête au bord de la fenêtre défilante.")
        XCTAssertTrue(body.contains(".contentShape(Rectangle())"), "Les touchers s'arrêtent au bord de la fenêtre défilante.")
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
        let attachments = try source("UniversalComposerBar+Attachments.swift")
        let toolbar = try source("UniversalComposerBar+Toolbar.swift")
        XCTAssertTrue(attachments.contains("ComposerDrawerTabs.tabs(offer: offer)"), "Le (+) lit la loi des onglets.")
        XCTAssertTrue(attachments.contains("ComposerDrawerTabs.plusTiles(offer: offer)"), "L'onglet Plus lit la loi de ses tuiles.")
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
/// Le témoin monte la VRAIE barre, câblée comme la conversation (photothèque,
/// caméra, sticker), dans une fenêtre réelle, et lit ce que VoiceOver lit : le
/// cadre de la pastille et celui de la première porte de droite. Deux mesures
/// font la propriété :
/// - la pastille est AVANT les portes et dans l'écran — rien ne la recouvre ;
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

        var body: some View {
            VStack {
                Spacer()
                UniversalComposerBar(
                    style: .light,
                    mode: .message,
                    selectedLanguage: "fr",
                    onStartRecording: {},
                    onStopRecordingToAttachment: {},
                    onSendRecording: {},
                    onCancelRecording: {},
                    externalIsRecording: false,
                    externalRecordingDuration: 0,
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
        let firstDoor: CGRect
    }

    private func measure(width: CGFloat, protectionsActive: Bool) throws -> Reach {
        let screen = RenderedScreen(Harness(width: width, protectionsActive: protectionsActive),
                                    size: CGSize(width: width, height: 874))
        screens.append(screen)
        let pill = try XCTUnwrap(posed(Self.pillLabel, in: screen),
                                 "Pastille de langue introuvable à \(width) pt — libellés : \(screen.labels)")
        let door = try XCTUnwrap(posed(Self.cameraLabel, in: screen),
                                 "Porte caméra introuvable à \(width) pt — libellés : \(screen.labels)")
        return Reach(pill: pill, firstDoor: door)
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
        (largeur \(reach.pill.width), entière \(wide.pill.width)), première porte à x \(reach.firstDoor.minX)
        """
        print("MESURE #9254 — \(figures)")

        XCTAssertGreaterThanOrEqual(reach.pill.minX, 0, "La pastille sort de l'écran — \(figures)",
                                    file: file, line: line)
        XCTAssertLessThanOrEqual(reach.pill.maxX, reach.firstDoor.minX + 0.5,
                                 "La pastille passe sous les portes de droite — \(figures)",
                                 file: file, line: line)
        XCTAssertEqual(reach.pill.width, wide.pill.width, accuracy: 0.5,
                       "La pastille est rognée — \(figures)", file: file, line: line)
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
        let code = try sourceOf("Meeshy/Features/Main/Components/UniversalComposerBar+Toolbar.swift")
        guard let start = code.range(of: "private var languageSelectorPill: some View {") else {
            return XCTFail("languageSelectorPill introuvable")
        }
        let body = code[start.upperBound...].prefix(900)
        XCTAssertTrue(body.contains("return Menu {"),
                      "Le toucher ouvre directement le menu des langues (Menu natif, #10366).")
        XCTAssertTrue(body.contains("ComposerLanguagePillLabel(flag: currentLangOption.flag, code: currentLangOption.code)"),
                      "La pastille de la barre pose le drapeau et son code.")
        XCTAssertTrue(body.contains(".accessibilityValue(currentLangOption.name)"),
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
