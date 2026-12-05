import XCTest
import MeeshyUI
@testable import Meeshy

/// #17095 — les icônes de l'en-tête de conversation répondent au doigt comme le
/// bouton d'appel : un cercle de verre INTERACTIF de 28 pt sur une cible de
/// 44 pt, la surbrillance système dès le toucher, et un menu d'appui long
/// présenté par un `Menu` natif à action primaire — jamais un `.contextMenu`,
/// qui soulève un aperçu après un délai et double le geste.
@MainActor
final class ConversationHeaderControlResponseTests: XCTestCase {

    private func source(_ relativeToApp: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent(relativeToApp)
        return AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
    }

    private static let views = "Meeshy/Features/Main/Views/"
    private static let glyphFile = views + "ConversationLayers/ConversationHeaderGlassGlyph.swift"

    private static let headerFiles = [
        views + "ConversationLayers/ConversationHeaderCallButton.swift",
        views + "ConversationView+HeaderControls.swift",
        views + "ConversationExpandedHeaderBand.swift",
        views + "ConversationGuestHeaderBar.swift",
        views + "ConversationView+Header.swift",
        views + "ConversationHelperViews.swift",
        views + "ConversationHeaderFlame.swift",
        "Meeshy/Features/Focal/Lens/ReadingModeChip.swift",
    ]

    // MARK: - Le gabarit partagé

    func test_style_isTheCallButtonTemplate() {
        XCTAssertEqual(ConversationHeaderGlassGlyph.diameter, MeeshyControlSize.small)
        XCTAssertEqual(ConversationHeaderGlassGlyph.diameter, 28)
        XCTAssertEqual(ConversationHeaderGlassGlyph.glassTintOpacity, 0.4)
        XCTAssertTrue(ConversationHeaderGlassGlyph.isGlassInteractive,
                      "le verre réagit au doigt dès le toucher, comme celui de l'appel")
        XCTAssertGreaterThanOrEqual(MeeshyControlSize.tapTarget, 44)
    }

    func test_glyph_appliesInteractiveGlassBeforeTheTapTarget() throws {
        let glyph = try source(Self.glyphFile)
        guard let glass = glyph.range(of: ".modifier(ConversationHeaderGlassSurface(shape: Circle(), accentHex: accentColor))"),
              let target = glyph.range(of: ".meeshyTapTarget()", range: glass.upperBound..<glyph.endIndex) else {
            return XCTFail("le glyphe partagé pose le verre interactif PUIS la cible de 44 pt")
        }
        XCTAssertLessThan(glass.lowerBound, target.lowerBound,
                          "le verre est dimensionné aux bornes courantes : après la cible, le cercle passerait de 28 à 44 pt")
    }

    /// #21691 — le verre de l'en-tête est celui du kit : une seule surface,
    /// `meeshyGlass`, teintée à l'accent et interactive ; plus d'`adaptiveGlass`
    /// recopié par le glyphe, le retour ou la puce de mode.
    func test_headerGlass_isTheKitSurface() throws {
        let glyph = try source(Self.glyphFile)
        XCTAssertTrue(glyph.contains("content.meeshyGlass(in: shape, tint: Color(hex: accentHex).opacity(ConversationHeaderGlassGlyph.glassTintOpacity), isInteractive: ConversationHeaderGlassGlyph.isGlassInteractive)"),
                      "la surface de l'en-tête est le verre du kit, teinté et interactif")
        for file in Self.headerFiles + [Self.glyphFile] {
            let text = try source(file)
            XCTAssertFalse(text.contains(".adaptiveGlass("), "\(file) redessine un verre hors du kit")
            XCTAssertFalse(text.contains(".adaptiveLiquidGlass("), "\(file) redessine un verre hors du kit")
        }
    }

    func test_everyHeaderIcon_drawsTheSharedGlyph() throws {
        let sites: [(file: String, what: String)] = [
            (Self.views + "ConversationLayers/ConversationHeaderCallButton.swift", "appel"),
            (Self.views + "ConversationView+HeaderControls.swift", "recherche"),
            (Self.views + "ConversationExpandedHeaderBand.swift", "ouvrir la conversation (aperçu)"),
            (Self.views + "ConversationGuestHeaderBar.swift", "partager, fermer (invité)"),
        ]
        for site in sites {
            XCTAssertTrue(try source(site.file).contains("ConversationHeaderGlassGlyph("),
                          "\(site.what) : l'icône dessine le glyphe partagé de l'en-tête")
        }
    }

    func test_noHeaderFile_recopiesTheCircleGlass() throws {
        for file in Self.headerFiles {
            XCTAssertFalse(try source(file).contains(".meeshyGlass(in: Circle()"),
                           "\(file) recopie le cercle de verre : il vit UNE fois, dans ConversationHeaderGlassGlyph")
        }
    }

    // MARK: - La surbrillance dès le toucher

    func test_noHeaderControl_optsOutOfTheSystemPressHighlight() throws {
        for file in Self.headerFiles {
            XCTAssertFalse(try source(file).contains(".buttonStyle(.plain)"),
                           "\(file) : `.plain` retire la surbrillance au toucher que porte l'appel")
        }
    }

    func test_backButton_answersAtTouchDown_notAfterRelease() throws {
        let back = try source(Self.views + "ConversationHelperViews.swift")
        guard let start = back.range(of: "struct ThemedBackButton"),
              let end = back.range(of: "struct ThemedAvatarButton") else {
            return XCTFail("ThemedBackButton introuvable")
        }
        let body = String(back[start.lowerBound..<end.lowerBound])
        XCTAssertFalse(body.contains("isPressed = true"),
                       "une échelle posée dans l'action ne joue qu'au relâcher : le retour d'appui arrive après le geste")
        XCTAssertTrue(back.contains(".modifier(ConversationHeaderGlassSurface(shape: Capsule(), accentHex: color))"),
                      "la capsule du retour est du verre interactif, teinté comme l'appel")
        XCTAssertTrue(body.contains(".meeshyTapTarget()"), "cible de 44 pt")
        XCTAssertFalse(body.contains("MeeshyColors.indigo300"),
                       "le dégradé du retour va de l'accent à la couleur secondaire de la conversation, jamais à un indigo en dur")
        XCTAssertTrue(body.contains("Color(hex: secondaryColor)"),
                      "le dégradé du retour lit la couleur secondaire de la conversation")
        XCTAssertFalse(body.contains(".spring("), "le retour s'anime par les jetons de MeeshyMotion")
    }

    func test_search_answersWithTheHeaderHaptic() throws {
        let controls = try source(Self.views + "ConversationView+HeaderControls.swift")
        guard let start = controls.range(of: "struct ConversationHeaderSearchButton") else {
            return XCTFail("ConversationHeaderSearchButton introuvable")
        }
        XCTAssertTrue(controls[start.lowerBound...].contains("HapticFeedback.light()"),
                      "la loupe ouvre la recherche avec l'haptique légère des autres actions de l'en-tête")
    }

    // MARK: - L'appui long présente un Menu natif

    func test_readingModeChip_tapCycles_longPressOpensANativeMenu() throws {
        let chip = try source("Meeshy/Features/Focal/Lens/ReadingModeChip.swift")
        XCTAssertTrue(chip.contains("Menu {") && chip.contains("primaryAction: {") && chip.contains("onCycle()"),
                      "toucher la puce fait défiler les modes, l'appui long ouvre le menu — un seul contrôle, comme l'appel")
        XCTAssertFalse(chip.contains(".contextMenu"),
                       "un `.contextMenu` soulève un aperçu après un délai : l'appui long passe par le Menu")
        XCTAssertTrue(chip.contains(".modifier(ConversationHeaderGlassSurface(shape: Capsule(), accentHex: model.accentHex))"),
                      "la capsule de la puce est du verre interactif, teinté comme l'appel")
        XCTAssertTrue(chip.contains(".meeshyTapTarget()"))
    }

    func test_directTitle_tapOpensDetails_longPressOpensANativeMenu() throws {
        let controls = try source(Self.views + "ConversationView+HeaderControls.swift")
        guard let start = controls.range(of: "private var titleButton"),
              let end = controls.range(of: "private var titleLabel") else {
            return XCTFail("bornes du bouton-titre introuvables")
        }
        let title = String(controls[start.lowerBound..<end.lowerBound])
        XCTAssertTrue(title.contains("Menu {") && title.contains("primaryAction: {") && title.contains("openInfo()"),
                      "en direct, toucher le titre ouvre les détails et l'appui long propose détails ou profil")
        XCTAssertFalse(title.contains(".contextMenu"))
    }

    /// #18297 — l'avatar de l'en-tête répond au doigt comme le retour : l'état
    /// pressé vient du style du bouton (au toucher, `springFast`, sans échelle
    /// sous « Réduire les animations »), jamais d'une échelle posée dans
    /// l'action, qui ne jouait qu'au relâcher. Son ombre ne suit plus le
    /// dépliement de l'en-tête : une ombre ne s'anime pas image par image.
    func test_avatar_answersAtTouchDown_andItsShadowIsNotAnimated() throws {
        let helpers = try source(Self.views + "ConversationHelperViews.swift")
        guard let start = helpers.range(of: "struct ThemedAvatarButton") else {
            return XCTFail("ThemedAvatarButton introuvable")
        }
        let avatar = String(helpers[start.lowerBound...])
        XCTAssertFalse(avatar.contains("isPressed = true"),
                       "une échelle posée dans l'action ne joue qu'au relâcher")
        XCTAssertFalse(avatar.contains(".settling($isPressed"),
                       "l'état pressé ne se rembobine pas à la main : le style du bouton le porte")
        XCTAssertTrue(avatar.contains(".buttonStyle(PressableButtonStyle())"),
                      "l'avatar pose l'état pressé du design system, réduit sous « Réduire les animations »")
        XCTAssertFalse(avatar.contains("radius: isExpanded"),
                       "l'ombre suit le dépliement de l'en-tête : elle se repeint à chaque image")
    }
}
