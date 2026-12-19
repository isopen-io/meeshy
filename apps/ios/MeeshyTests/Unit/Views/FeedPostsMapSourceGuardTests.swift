import XCTest
@testable import Meeshy

// MARK: - La carte des posts vit DANS « À proximité », et « À proximité » EST le bouton carte

/// **La carte « Posts sur la carte » a fusionné dans « À proximité »** sous un
/// mode Discover réservé au staff de la plateforme (MODERATOR / ADMIN /
/// BIGBOSS) — directive du 2026-08-26, toujours en vigueur : il n'y a qu'UNE
/// entrée de carte dans le header du feed, et elle pousse `.nearbyDiscovery()`.
///
/// Depuis #21316, cette entrée PORTE l'icône de carte — un pin 📍 (`MapPinGlyph`,
/// `meeshy.pin`, la goutte inversée Meeshy, #21528) depuis le 2026-12-04, le plan replié `map.fill` avant : c'est LE
/// bouton carte du Feed, et le header gagne le bouton Amis à sa droite. Le
/// header porte donc TROIS entrées, dans cet ordre : les Réels, la carte, les
/// Amis. Ce que la garde continue d'interdire est le retour d'une SECONDE carte
/// (le bouton `postsMapButton` du 2026-08-13 et son écran plein cadre).
@MainActor
final class NearbyDiscoverModeSourceGuardTests: XCTestCase {

    private func viewsDirectory() -> URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // Views/
            .deletingLastPathComponent()   // Unit/
            .deletingLastPathComponent()   // MeeshyTests/
            .deletingLastPathComponent()   // ios/
            .appendingPathComponent("Meeshy/Features/Main/Views")
    }

    private func source(_ file: String) throws -> String {
        AppSourceGuard.stripComments(
            try String(contentsOf: viewsDirectory().appendingPathComponent(file), encoding: .utf8)
        )
    }

    /// Les DEUX chemins (iPad `FeedView`, iPhone `ThemedFeedOverlay`) portent le
    /// même trio — c'est la divergence iPhone/iPad qui avait motivé la garde
    /// d'origine, et elle vaut toujours.
    func test_feedHeader_carriesReelsThenTheMapThenFriends_andNoSecondMap() throws {
        let pushCalls = [
            "FeedView.swift": "routerCommands.push(.nearbyDiscovery())",
            "RootViewComponents.swift": "router.push(.nearbyDiscovery())"
        ]
        for (file, pushCall) in pushCalls {
            let feed = try source(file)
            let actions = try XCTUnwrap(
                block(after: "private var feedHeaderActions: some View", in: feed),
                "\(file) : les actions du header ont disparu."
            )
            let reels = try XCTUnwrap(actions.range(of: "reelsButton"), "\(file) : le bouton Réels reste.")
            let map = try XCTUnwrap(actions.range(of: "mapButton"), "\(file) : le bouton carte reste.")
            let friends = try XCTUnwrap(actions.range(of: "FriendsHeaderButton("), "\(file) : le bouton Amis (#21316).")
            XCTAssertTrue(reels.lowerBound < map.lowerBound, "\(file) : Réels puis la carte.")
            XCTAssertTrue(map.lowerBound < friends.lowerBound, "\(file) : la carte puis les Amis.")
            XCTAssertFalse(
                actions.contains(".hiddenWhileScrolling()"),
                "\(file) : les actions de l'en-tête restent visibles pendant le défilement (#24573)."
            )

            for forbidden in ["postsMapButton", "feed.header.map", "FeedPostsMapView(", "showPostsMap", "nearbyButton"] {
                XCTAssertFalse(
                    feed.contains(forbidden),
                    "\(file) : « \(forbidden) » — il n'y a qu'UNE carte dans le header du feed, " +
                    "celle qui pousse « À proximité » (où vit la carte des posts, mode Discover, staff seulement)."
                )
            }
            let mapButton = try XCTUnwrap(
                block(after: "private var mapButton: some View", in: feed),
                "\(file) : le bouton carte a disparu."
            )
            XCTAssertTrue(mapButton.contains("Image(meeshySymbol: MapPinGlyph.systemImage)"), "\(file) : le bouton carte porte le pin de carte partagé.")
            XCTAssertTrue(mapButton.contains(pushCall), "\(file) : le bouton carte pousse la route SANS coordonnée.")
            XCTAssertTrue(feed.contains("accessibilityIdentifier(\"feed.header.reels\")"), file)
            XCTAssertTrue(feed.contains("accessibilityIdentifier(\"feed.header.nearby\")"), file)
        }
    }

    /// Le picker de modes ne liste pas les cas en dur : il itère
    /// `availableModes`, seul site où le rôle du lecteur décide. Un segment
    /// « Discover » écrit à la main dans la vue échapperait à cette règle.
    func test_nearbyModePicker_isDrivenByAvailableModes_andDiscoverRendersTheFeedPostsMap() throws {
        let nearby = try source("NearbyDiscoveryView.swift")
        XCTAssertTrue(
            nearby.contains("ForEach(viewModel.availableModes"),
            "le picker de modes doit itérer availableModes — c'est là que le rôle filtre Discover."
        )
        XCTAssertFalse(
            nearby.contains(".tag(NearbyDiscoveryMode.discover)"),
            "aucun segment Discover posé à la main : il passerait sous la règle de rôle."
        )
        XCTAssertTrue(
            nearby.contains("PostsMapRepresentable(posts: viewModel.discoverPosts"),
            "le mode Discover rend la carte des posts du fil (celle du bouton carte d'hier)."
        )
    }

    /// Le wrapper plein écran d'hier n'a plus d'hôte : seule la carte
    /// (`PostsMapRepresentable`) survit, réutilisée par « À proximité ».
    func test_fullScreenMapWrapper_isGone() throws {
        let map = try source("FeedPostsMapView.swift")
        XCTAssertFalse(map.contains("struct FeedPostsMapView"), "le wrapper plein écran est retiré.")
        XCTAssertTrue(map.contains("struct PostsMapRepresentable"), "la carte réutilisable reste.")
        XCTAssertFalse(map.contains("private struct PostsMapRepresentable"), "elle doit être visible de NearbyDiscoveryView.")
    }

    /// Les trois entrées de carte des en-têtes (Feed iPhone, Feed iPad, Chats) portent LE pin 📍 : une seule valeur.
    func test_headerMapEntries_shareTheMapPinGlyph() throws {
        XCTAssertEqual(MapPinGlyph.systemImage, "meeshy.pin")
        XCTAssertEqual(FriendsMapHeaderButton.systemImage, MapPinGlyph.systemImage)
        for file in ["FeedView.swift", "RootViewComponents.swift", "FriendsHeaderButton.swift"] {
            XCTAssertFalse(try source(file).contains("\"map.fill\""), "\(file) : plus de plan replié dans un en-tête.")
        }
    }

    /// Le dézoom de la carte unifiée arrêtait l'app (rapport MetricKit du 2026-12-04) : VectorKit lit la nappe de
    /// densité et les épingles hors du fil principal. Ni l'une ni les autres ne doivent hériter de l'isolation MainActor.
    func test_unifiedMapOverlayAndAnnotations_areNotMainActorIsolated() throws {
        let url = viewsDirectory()
            .deletingLastPathComponent()   // Main/
            .deletingLastPathComponent()   // Features/
            .appendingPathComponent("UnifiedMap/UnifiedMapCanvas.swift")
        let canvas = AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
        XCTAssertTrue(canvas.contains("nonisolated final class UnifiedMapDensityCloud: NSObject, MKOverlay"))
        XCTAssertTrue(canvas.contains("nonisolated final class UnifiedMapPublicationAnnotation: NSObject, MKAnnotation"))
        XCTAssertTrue(canvas.contains("nonisolated final class UnifiedMapDensityCloudRenderer: MKOverlayRenderer"))
    }

    /// Bloc délimité par accolades équilibrées à partir de la première `{` qui
    /// suit `anchor` — sans lui, l'ordre serait mesuré sur le FICHIER entier.
    private func block(after anchor: String, in code: String) -> String? {
        guard let start = code.range(of: anchor),
              let open = code[start.upperBound...].firstIndex(of: "{") else { return nil }
        var depth = 0
        var index = open
        while index < code.endIndex {
            if code[index] == "{" { depth += 1 }
            if code[index] == "}" {
                depth -= 1
                if depth == 0 { return String(code[code.index(after: open)..<index]) }
            }
            index = code.index(after: index)
        }
        return nil
    }
}
