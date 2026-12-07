import Foundation
import MeeshySDK

/// **La légende d'une story ou d'un réel et la carte du contenu qu'elle cite**
/// (#19363, sur la décision #21305 : « la carte remplace le lien »).
///
/// Deux questions, une réponse chacune :
/// - QUEL lien devient carte : le premier lien de contenu Meeshy de la légende
///   (post, réel, story, humeur ; adresse directe ou lien suivi `/l/<jeton>`),
///   jamais celui du contenu légendé lui-même ;
/// - QUAND l'adresse quitte le texte lu : tant que la carte la représente —
///   en chargement (la place est déjà tenue), carte montrée, ou contenu
///   indisponible. Sur une panne sans rien en cache, ou un lien suivi qui ne
///   désigne pas un contenu, la carte s'efface et le lien seul reste : il ne
///   disparaît jamais sans que rien ne le remplace.
///
/// Affichage seulement : la légende stockée n'est jamais réécrite, un ancien
/// client garde son lien.
@MainActor
enum CaptionContentLink {

    /// Le balayage `NSDataDetector` ne se rejoue pas à chaque rendu du lecteur
    /// (la story se ré-évalue à chaque battement de sa progression) : une
    /// élection par légende, gardée en mémoire bornée.
    private static let elections: NSCache<NSString, Election> = {
        let cache = NSCache<NSString, Election>()
        cache.countLimit = 64
        return cache
    }()

    static func match(in caption: String, excludingPostId excluded: String?) -> ContentLinkMatch? {
        guard !caption.isEmpty else { return nil }
        let key = "\(excluded ?? "")\u{1F}\(caption)" as NSString
        if let known = elections.object(forKey: key) { return known.match }
        let match = ContentLinkMatch.first(among: LinkPreviewFetcher.urls(in: caption), excludingPostId: excluded)
        elections.setObject(Election(match), forKey: key)
        return match
    }

    static func displayedCaption(_ caption: String, hiding match: ContentLinkMatch,
                                 phase: ContentLinkCardViewModel.Phase) -> String {
        guard representsLink(phase) else { return caption }
        return ContentLinkDisplayText.hiding(match.url, in: caption)
    }

    private static func representsLink(_ phase: ContentLinkCardViewModel.Phase) -> Bool {
        switch phase {
        case .loading, .card, .unavailable: return true
        case .fallback: return false
        }
    }

    private final class Election {
        nonisolated deinit {}
        let match: ContentLinkMatch?

        init(_ match: ContentLinkMatch?) {
            self.match = match
        }
    }
}
