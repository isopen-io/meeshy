import XCTest
import SwiftUI
import MeeshyUI
@testable import Meeshy

/// #9082, puis #24353 (A2) : la caméra est la fin du champ au repos, son appui
/// long ouvre la photothèque ; le sticker garde un chemin chez chaque hôte.
/// Chaque porte n'existe que si l'hôte sait l'ouvrir (loi 4).
final class ComposerGlassDoorsTests: XCTestCase {

    /// L'appui long sur la caméra ouvre la photothèque, et VoiceOver l'a en
    /// action nommée (loi 1 : un raccourci n'est jamais le seul chemin).
    func test_cameraDoor_longPressOpensTheLibrary_withANamedAction() throws {
        let toolbar = AppSourceGuard.stripComments(try String(
            contentsOf: URL(fileURLWithPath: #filePath)
                .deletingLastPathComponent().deletingLastPathComponent()
                .deletingLastPathComponent().deletingLastPathComponent()
                .appendingPathComponent("Meeshy/Features/Main/Components/UniversalComposerBar+Toolbar.swift"),
            encoding: .utf8))
        let line = try source("UniversalComposerBar+OneLine.swift")
        let side = try source("ComposerFieldSideDoors.swift")
        XCTAssertFalse(toolbar.contains("case .library:"), "La bande ne rend plus de porte photothèque.")
        XCTAssertTrue(side.contains("ComposerCameraDoorButton("), "La caméra est une porte à deux gestes, à côté du champ (#25386).")
        XCTAssertTrue(side.contains("onLongPress: onLibrary") && line.contains("onLibrary: onPhotoLibrary"), "L'appui long sur la caméra ouvre la photothèque.")
        XCTAssertTrue(toolbar.contains("\"composer.a11y.openFullLibrary\""), "VoiceOver a l'action « Ouvrir la photothèque ».")
        XCTAssertTrue(toolbar.contains(".accessibilityAction(named:"), "L'appui long existe en action nommée.")
    }

    /// Un appui long qui a ouvert la photothèque n'ouvre pas AUSSI la caméra
    /// au relâcher (relevé en recette : 1,2 s ouvrait la caméra).
    func test_cameraPress_releaseAfterLongPress_doesNotOpenTheCamera() {
        var hold = ComposerHoldLatch()
        hold.fire()
        XCTAssertTrue(hold.consumesTap(), "le relâcher de l'appui long n'ouvre pas la caméra")
        XCTAssertFalse(hold.consumesTap(), "le toucher suivant l'ouvre")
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
        guard let law = body.range(of: "guard !hold.consumesTap() else { return }"),
              let open = body.range(of: "onCamera()") else {
            return XCTFail("tap() doit garder l'ouverture de la caméra par le loquet ComposerHoldLatch — corps : \(body)")
        }
        XCTAssertLessThan(law.lowerBound, open.lowerBound, "La loi se consulte AVANT d'ouvrir la caméra.")
    }

    /// Loi 1 (#22113) : un hôte dont le (+) ne sert pas l'onglet Emoji ouvre sa
    /// feuille de stickers par l'appui long de l'emoji — le sticker garde un chemin.
    func test_largeEmojis_withoutTheDrawerTab_fallBackToTheHostStickerSheet() throws {
        let line = try source("UniversalComposerBar+OneLine.swift")
        XCTAssertTrue(line.contains("guard resolvedShowAttachment, drawerOffer.emoji else { resolvedOnStickerPicker?(); return }"),
                      "Sans onglet Emoji servi, la feuille de stickers de l'hôte prend le relais.")
        let layout = try source("UniversalComposerBar+Layout.swift")
        XCTAssertTrue(layout.contains("onMoreEmojis: openLargeEmojis"),
                      "Sans porte emoji (#24592), le (+) de la rangée d'emojis ouvre le panneau en grand.")
    }

    func test_line_hasNoMoodIndicator() throws {
        let toolbar = try source("UniversalComposerBar+Toolbar.swift")
        let line = try source("UniversalComposerBar+OneLine.swift")
        XCTAssertFalse((toolbar + line).contains("textAnalyzer.sentiment"), "L'indicateur d'humeur n'est pas sur la ligne.")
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
        XCTAssertTrue(panel.contains("ComposerDrawerTabs.tabs(offer: seed.offer.served(by: wired), asking: asking)"),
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
        let line = try source("UniversalComposerBar+OneLine.swift")
        XCTAssertFalse(toolbar.contains("resolvedOnCamera"), "Plus de porte Caméra dans une rangée d'outils (A1).")
        XCTAssertTrue(line.contains("onCamera: resolvedOnCamera"), "La ligne remet la caméra au bouton posé à côté du champ (#25386).")
        XCTAssertTrue(try source("ComposerFieldSideDoors.swift").contains("} else if let onCamera {"), "La porte Caméra est un bouton rond à côté du champ (#25386).")
        XCTAssertTrue(line.contains("resolvedOnStickerPicker"), "La feuille de stickers reste pour un hôte sans onglet.")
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

    /// Le libellé du sticker suggéré jusqu'à son emoji : `ComposerSuggestedStickerButton` ouvre les stickers.
    private static var suggestedStickerPrefix: String {
        String(localized: "composer.suggestedSticker.open",
               defaultValue: "Sticker suggéré, %@. Ouvrir les stickers", bundle: .main)
            .components(separatedBy: "%@")[0]
    }

    private struct Harness: View {
        let width: CGFloat
        let protectionsActive: Bool
        var servesStickerTab = false
        var hidesAttachment = false
        /// Avec le focus et une première frappe, la fin du champ porte la langue (A3, #25933).
        var focused = true
        @State private var focusRequest = false
        @State private var draft = ""

        var body: some View {
            VStack {
                Spacer()
                UniversalComposerBar(
                    style: .light,
                    mode: .message,
                    forceHideAttachment: hidesAttachment,
                    selectedLanguage: "fr",
                    onLanguageChange: { _ in },
                    textBinding: $draft,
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
                    isViewOnceEnabled: .constant(protectionsActive),
                    focusTrigger: $focusRequest
                )
            }
            .frame(width: width, height: 874)
            .task {
                guard focused else { return }
                focusRequest = true
                draft = "Bonjour"
            }
        }
    }

    private struct Reach {
        let pill: CGRect
        let field: CGRect
        let text: CGRect

        /// La largeur de la pastille à l'échelle 1 : le champ grossit de 2 % au focus, largeur ET hauteur ensemble
        /// (#25629). Une pastille rognée perd sa largeur sans perdre sa hauteur, et se voit donc toujours.
        var pillWidthAtScaleOne: CGFloat { pill.width * MeeshyControlSize.tapTarget / pill.height }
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
        return settled(Reach(pill: pill, field: field, text: text), in: screen)
    }

    /// Au focus, la baguette quitte le champ et la pastille y entre, animées : les trois cadres se relisent
    /// ENSEMBLE jusqu'à ce que le texte s'arrête à la pastille (#25553). Un vrai recouvrement ne se résorbe
    /// jamais : la borne passée, les assertions jugent les derniers cadres lus.
    private func settled(_ first: Reach, in screen: RenderedScreen, borne: TimeInterval = 10) -> Reach {
        var reach = first
        let deadline = Date().addingTimeInterval(borne)
        while reach.text.maxX > reach.pill.minX + 0.5, Date() < deadline {
            RunLoop.current.run(until: Date().addingTimeInterval(0.05))
            guard let pill = screen.frame(labeledPrefix: Self.pillLabel),
                  let text = screen.frame(labeledPrefix: Self.fieldLabel),
                  let field = screen.frame(of: ComposerFieldCapsule.accessibilityID, borne: 1) else { continue }
            reach = Reach(pill: pill, field: field, text: text)
        }
        print("MESURE #25553 — texte \(first.text.minX)→\(first.text.maxX) puis \(reach.text.minX)→\(reach.text.maxX), pastille à \(reach.pill.minX)")
        return reach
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
        XCTAssertEqual(reach.pillWidthAtScaleOne, wide.pillWidthAtScaleOne, accuracy: 0.5,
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
    /// #25386 : au repos, le sticker flotte à droite de la petite pastille,
    /// comme au focus ; la caméra reste à côté du champ, sans porte Photos.
    func test_conversationRow_atRest_hasNoPhotosDoor_andFloatsTheSticker() throws {
        let screen = RenderedScreen(Harness(width: 402, protectionsActive: false, servesStickerTab: true, focused: false),
                                    size: CGSize(width: 402, height: 874))
        screens.append(screen)
        XCTAssertNotNil(posed(Self.cameraLabel, in: screen), "La caméra reste à côté du champ — libellés : \(screen.labels)")
        XCTAssertFalse(screen.labels.contains(Self.photosLabel), "Plus de porte Photos — libellés : \(screen.labels)")
        XCTAssertTrue(screen.labels.contains { $0 == Self.stickerLabel || $0.hasPrefix(Self.suggestedStickerPrefix) },
                      "Le sticker flotte au repos — libellés : \(screen.labels)")
    }

    /// #22113, revue du lot : une porte ne disparaît parce qu'un AUTRE chemin
    /// existe que si cet autre chemin est atteignable sur l'hôte. L'aperçu de
    /// conversation cache le (+) mais confie une destination sticker : le champ
    /// n'a plus de porte emoji (#24592), la porte Sticker du bout de ligne reste
    /// le chemin des stickers (F2, loi 1). Depuis que le sticker suggéré se
    /// replie sur le catalogue (`ComposerStickerSuggestion.pick`), c'est lui qui
    /// tient cette place et ouvre les stickers ; la porte générique ne paraît
    /// qu'à défaut de suggestion (#24768). L'un ou l'autre, jamais aucun.
    func test_rowWithoutTheDrawer_keepsTheStickerDoorLeadingToStickers() throws {
        let screen = RenderedScreen(Harness(width: 402, protectionsActive: false,
                                            servesStickerTab: true, hidesAttachment: true, focused: false),
                                    size: CGSize(width: 402, height: 874))
        screens.append(screen)
        let path = posed(Self.suggestedStickerPrefix, in: screen) ?? screen.frame(labeledPrefix: Self.stickerLabel)
        XCTAssertNotNil(path,
                        "Le (+) caché, le sticker suggéré ou la porte Sticker reste le chemin des stickers — libellés : \(screen.labels)")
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
        XCTAssertTrue(ConversationComposerFold.offersFoldButton(presentation: .expanded))
    }

    /// #24354, D1 : le glissé réduit aussi la barre focalisée — plus de ⌄ visible à masquer pendant la frappe.
    func test_fold_staysOfferedWhileComposing_soTheSwipeReducesAFocusedBar() throws {
        let fold = try source("Meeshy/Features/Main/Components/CommentComposerFold.swift")
        XCTAssertTrue(fold.contains("guard ConversationComposerFold.offersFoldButton(presentation: isFolded ? .folded : .expanded) else"))
    }

    func test_fold_isNotOfferedOnAFoldedBar() {
        XCTAssertFalse(ConversationComposerFold.offersFoldButton(presentation: .folded))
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
        XCTAssertEqual(ComposerToolbarRowLaw.survivors(recording: false, panelOpen: true, hasCounter: true, offersFold: true,
                                                       foldSurvivesRecording: false, foldSurvivesPanel: true).last, .fold)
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
