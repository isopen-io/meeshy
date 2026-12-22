import XCTest

/// Passe d'interface « feed » (#21859, constats feed-32 et feed-33) : la liste des
/// communautés ne montre qu'un seul « Créer », et les écrans de communauté
/// bougent sur les jetons de K26, « Réduire les animations » compris.
final class CommunityScreensMotionGuardTests: XCTestCase {

    private static func source(_ file: String) -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI/Community/\(file)")
        let text = (try? String(contentsOf: url, encoding: .utf8)) ?? ""
        return text.components(separatedBy: "\n")
            .filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("//") }
            .joined(separator: "\n")
    }

    private static let files = ["CommunityListScreen.swift", "CommunityCreateScreen.swift", "CommunitySettingsScreen.swift",
                                 "CommunityDetailScreen.swift", "CommunityAddChannelScreen.swift"]

    func test_listHeaderPlus_hidesExactlyWhenTheEmptyStateOffersCreation() {
        let source = Self.source("CommunityListScreen.swift")
        XCTAssertTrue(source.contains("if phase != .empty {"),
                      "le « + » de l'en-tête doublait « Créer une communauté » de l'état vide")
        XCTAssertTrue(source.contains("case .empty:"), "l'état vide est la phase où le « + » se tait")
    }

    func test_communityScreens_declareNoLocalSpringNorBareWithAnimation() {
        for file in Self.files {
            let source = Self.source(file)
            XCTAssertFalse(source.contains(".spring("), "\(file) déclare encore un ressort local")
            XCTAssertFalse(source.contains("withAnimation"), "\(file) anime encore hors des jetons")
            XCTAssertFalse(source.contains("animation: .default"), "\(file) relâche encore sur une courbe locale")
            XCTAssertFalse(source.contains("MeeshyAnimation.springFast"), "\(file) lit encore l'ancienne table")
        }
    }

    func test_listCascade_isTheRiseToken_cappedByTheKitDelay() {
        let source = Self.source("CommunityListScreen.swift")
        XCTAssertTrue(source.contains("MeeshyMotion.animation(.rise, reduce: reduceMotion)?.delay(MeeshyMotion.delay(index: index))"))
        XCTAssertFalse(source.contains("Double(index) * 0.04"))
    }

    func test_screensThatAnimateImperatively_readReduceMotion() {
        for file in Self.files where Self.source(file).contains("meeshyWithMotion(") {
            let source = Self.source(file)
            XCTAssertTrue(source.contains("MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)"),
                          "\(file) anime sans lire « Réduire les animations »")
        }
    }

    // MARK: - Passe « contacts » (#25669) : les gestes de communauté sont ceux du kit

    func test_detailActions_whenDrawn_areKitTilesInAGrid() {
        let source = Self.source("CommunityDetailScreen.swift")
        XCTAssertTrue(source.contains("MeeshyActionGrid {"))
        XCTAssertTrue(source.contains("MeeshyLabeledAction(title:"))
        XCTAssertFalse(source.contains("func actionButton("), "la tuile dessinée à la main est retirée")
        XCTAssertTrue(source.contains("isPending: viewModel.isJoining"), "« Rejoindre » dit son attente par le bouton du kit")
    }

    func test_list_whenDrawn_createsAndSearchesThroughTheKit() {
        let source = Self.source("CommunityListScreen.swift")
        XCTAssertTrue(source.contains("MeeshyGlassButton("), "« + » est un disque de verre du kit")
        XCTAssertTrue(source.contains("MeeshyField(placeholder, text: viewModel.searchText, input: .search"))
        let searchBar = source.components(separatedBy: "private var searchBar").dropFirst().first?
            .components(separatedBy: "\n    private ").first ?? ""
        XCTAssertTrue(searchBar.contains("tone: .theme"),
                      "sans ton, le champ hérite de `.deep` et écrit blanc sur le fond clair du thème")
        XCTAssertFalse(source.contains("\"plus.circle.fill\""), "aucun « + » en dégradé posé à la main")
    }

    func test_create_whenDrawn_submitsThroughTheKitAndRemovesByTheWholeCapsule() {
        let source = Self.source("CommunityCreateScreen.swift")
        XCTAssertTrue(source.contains("isPending: isCreating"))
        XCTAssertFalse(source.contains(".font(.system(size: 8"), "la croix de 8 pt n'est plus la seule cible")
    }

    func test_settings_whenDrawn_editsThroughNamedGlassFaces() {
        let source = Self.source("CommunitySettingsScreen.swift")
        XCTAssertTrue(source.contains("community.settings.avatar.edit"), "le crayon de l'avatar a un nom")
        XCTAssertFalse(source.contains("\"pencil.circle.fill\""))
        XCTAssertTrue(source.contains("MeeshyGlassButtonFace(systemImage: \"photo.fill\""))
    }

    func test_joinRequestsAndInvites_whenDrawn_useTheKit() {
        XCTAssertTrue(Self.source("CommunityJoinRequestsSection.swift").contains("MeeshyGlassButton(systemImage: systemImage"))
        XCTAssertFalse(Self.source("CommunityJoinRequestsSection.swift").contains(".opacity(busy ? 0.4 : 1)"))
        XCTAssertTrue(Self.source("CommunityInviteScreen.swift").contains(".meeshyMotion(.morph, value: alreadyInvited)"))
    }
}
