import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Les mêmes cibles hors du lecteur de stories (#25084)

/// **Ce que la scène d'un post, d'un réel ou de la galerie laisse ouvrir** —
/// à poser sur le canvas lui-même, avant tout cadrage : les cibles suivent alors
/// la scène agrandie, décalée ou réduite.
struct SceneOpeningsMount: ViewModifier {
    let openings: SceneOpenings?
    let accentColor: String
    /// `false` pour une page voisine, montée d'avance.
    let isOnScreen: Bool
    /// `false` pour une vignette, dont le toucher reste à son hôte.
    let opens: Bool

    init(_ document: CanvasV3, scene: Int = 0, accentColor: String, isOnScreen: Bool = true, opens: Bool = true) {
        self.init(openings: SceneOpenings(document: document, sceneIndex: scene), accentColor: accentColor,
                  isOnScreen: isOnScreen, opens: opens)
    }

    /// Pour un hôte qui tient les effets de la scène, pas son document.
    init(effects: StoryEffects?, accentColor: String) {
        self.init(openings: effects.map(SceneOpenings.init(effects:)), accentColor: accentColor,
                  isOnScreen: true, opens: true)
    }

    private init(openings: SceneOpenings?, accentColor: String, isOnScreen: Bool, opens: Bool) {
        self.openings = openings
        self.accentColor = accentColor
        self.isOnScreen = isOnScreen
        self.opens = opens
    }

    func body(content: Content) -> some View {
        content.overlay {
            if let openings, !openings.isEmpty {
                SceneOpeningsLayer(openings: openings, accentColor: accentColor, isOnScreen: isOnScreen, opens: opens)
            }
        }
    }
}

/// Les cibles et ce qu'elles ouvrent : un lieu en plein écran, un lien et un
/// profil par la racine de l'app (`InAppLinks`).
struct SceneOpeningsLayer: View {
    let openings: SceneOpenings
    let accentColor: String
    let isOnScreen: Bool
    let opens: Bool

    @State private var openedPlace: BubbleFullscreenPlace?
    @Environment(\.openURL) private var openURL

    var body: some View {
        StoryReaderSceneTapTargets(openings: openings, isOnScreen: isOnScreen, opens: opens,
                                   onPlace: { openedPlace = BubbleFullscreenPlace(place: $0) },
                                   onProfile: { person in Self.profileURL(of: person).map { openURL($0) } })
            .modifier(PlaceZoomCover(item: $openedPlace, accentColor: accentColor, senderName: nil))
    }

    /// L'adresse d'un profil, que la racine ouvre dans l'app.
    static func profileURL(of person: ProfileSheetUser) -> URL? {
        person.username.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed)
            .flatMap { URL(string: "https://meeshy.me/u/\($0)") }
    }
}
