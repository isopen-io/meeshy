import XCTest

/// #25399 — les réglages d'une conversation suivent le kit : l'envoi d'une
/// image se lit SUR son contrôle d'édition (aucun voile sur la bannière ou
/// l'avatar), le titre ne s'écrit qu'une fois, et les actions rares derrière
/// « Plus » sont des boutons du kit.
final class ConversationSettingsKitSourceGuardTests: XCTestCase {

    private func source() throws -> String {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        return try String(
            contentsOf: root.appendingPathComponent("Sources/MeeshyUI/Conversation/ConversationSettingsView.swift"),
            encoding: .utf8
        )
    }

    private func visualSection(_ source: String) throws -> String {
        let start = try XCTUnwrap(source.range(of: "private var visualSection: some View {"))
        let end = try XCTUnwrap(source.range(of: "private var bannerView: some View {"))
        return String(source[start.upperBound..<end.lowerBound])
    }

    func test_visualSection_envoiEnCours_seLitSurLeControleSansVoile() throws {
        let section = try visualSection(try source())
        XCTAssertFalse(section.contains("Color.black.opacity(0.4)"), "plus de voile noir sur la bannière ni l'avatar")
        XCTAssertFalse(section.contains("ProgressView()"), "la progression passe par MeeshyProgressRing, sur le contrôle")
        XCTAssertEqual(section.components(separatedBy: "MeeshyProgressRing(progress: nil").count - 1, 2,
                       "un anneau par contrôle d'édition : bannière et avatar")
    }

    func test_visualSection_controlesDEdition_passentParLeVerreDuKit() throws {
        let section = try visualSection(try source())
        XCTAssertFalse(section.contains("Capsule().fill("), "le bouton « Modifier » n'est plus une capsule faite main")
        XCTAssertTrue(section.contains(".meeshyGlass(in: Capsule(), tone: .deep)"))
        XCTAssertTrue(section.contains("MeeshyGlassButtonFace(systemImage: \"pencil\", size: .s32"))
        XCTAssertFalse(section.contains("pencil.circle.fill"))
    }

    /// Le disque du kit tait son glyphe : sans nom posé sur le sélecteur, le
    /// crayon de l'avatar serait un bouton muet pour VoiceOver.
    func test_visualSection_crayonDeLAvatar_gardeUnNomAccessible() throws {
        let section = try visualSection(try source())
        XCTAssertTrue(section.contains("conversation.settings.avatar.change"))
        XCTAssertTrue(section.contains(".accessibilityLabel(isUploadingAvatar ? uploadingLabel : avatarEditLabel)"))
    }

    func test_visualSection_titre_nEstPasRepeteSousLAvatar() throws {
        let section = try visualSection(try source())
        XCTAssertFalse(section.contains("Text(viewModel.title.isEmpty"), "le champ Titre l'écrit déjà")
    }

    /// Le libellé au-dessus du champ le nomme déjà : un texte indicatif qui
    /// le redit est un doublon, et une phrase de plus serait une explication
    /// sur un champ que tout le monde connaît. Le nom reste pour VoiceOver.
    func test_description_neRepetePasSonLibelle_etGardeSonNomAccessible() throws {
        let code = try source()
        XCTAssertFalse(code.contains("TextField(String(localized: \"conversation.settings.field.description\""))
        XCTAssertFalse(code.contains("conversation.settings.field.description.placeholder"))
        XCTAssertTrue(code.contains("TextField(text: $viewModel.descriptionText, axis: .vertical) { EmptyView() }"))
        XCTAssertTrue(code.contains(".accessibilityLabel(descriptionLabel)"))
    }

    func test_plus_seDeplieParLeJetonRise_etSesActionsSontDesBoutonsDuKit() throws {
        let code = try source()
        XCTAssertFalse(code.contains("withAnimation(.easeInOut"))
        XCTAssertTrue(code.contains("meeshyWithMotion(.rise, reduceMotion: reduce) { showMoreActions.toggle() }"))
        let more = try XCTUnwrap(code.components(separatedBy: "private var moreActions: some View {").last)
        XCTAssertEqual(more.components(separatedBy: "kind: .danger, width: .fill, isDestructive: true").count - 1, 3)
        XCTAssertFalse(more.contains("MeeshyColors.error.opacity(0.1)"))
    }
}
