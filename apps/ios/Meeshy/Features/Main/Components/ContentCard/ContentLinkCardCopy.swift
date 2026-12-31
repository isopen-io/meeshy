import Foundation
import MeeshySDK

/// Les mots de la carte d'un lien de contenu (#19332) — ceux que l'app emploie
/// déjà pour les quatre types (« Publication », « Réel », « Story »,
/// « Humeur ») et pour « Publication de X », plus les seuls qui manquaient,
/// tous au catalogue de l'app dans ses sept langues.
enum ContentLinkCardCopy {

    static func kind(_ kind: PostType) -> String {
        switch kind {
        case .post: return String(localized: "content.kind.post", defaultValue: "Publication", bundle: .main)
        case .reel: return String(localized: "content.kind.reel", defaultValue: "Réel", bundle: .main)
        case .story: return String(localized: "content.kind.story", defaultValue: "Story", bundle: .main)
        case .status: return String(localized: "content.kind.mood", defaultValue: "Humeur", bundle: .main)
        }
    }

    /// « Publication de Amani Diallo » — les mots du partage (`share.preview.*`).
    static func byAuthor(_ kind: PostType, author: String) -> String {
        let format: String
        switch kind {
        case .post: format = String(localized: "share.preview.post", defaultValue: "Publication de %@", bundle: .main)
        case .reel: format = String(localized: "share.preview.reel", defaultValue: "Réel de %@", bundle: .main)
        case .story: format = String(localized: "share.preview.story", defaultValue: "Story de %@", bundle: .main)
        case .status: format = String(localized: "contentCard.byAuthor.mood", defaultValue: "Humeur de %@", bundle: .main)
        }
        return String(format: format, author)
    }

    static var unavailable: String {
        String(localized: "feed.post.detail.unavailable.title", defaultValue: "Ce contenu n'est plus disponible", bundle: .main)
    }

    static var opensHint: String {
        String(localized: "search.posts.opens", defaultValue: "Ouvre le contenu", bundle: .main)
    }

    static var loading: String {
        String(localized: "skeleton.link_row.loading", defaultValue: "Chargement d'un lien", bundle: .main)
    }

    static var saved: String {
        String(localized: "contentCard.a11y.saved", defaultValue: "Dans vos favoris", bundle: .main)
    }

    /// « 1 234 vues », accordé par le catalogue (la clé du compteur de vues
    /// d'un média de bulle).
    static func views(_ count: Int) -> String {
        String(localized: "bubble.media.a11y.viewCount", defaultValue: "\(count) vues", bundle: .main)
    }

    /// « 12 j'aime », « 3 commentaires » : les phrases du fil, accordées par le catalogue.
    static func likes(_ count: Int) -> String {
        String(localized: "feed.post.repost.likes_count", defaultValue: "\(count) j'aime", bundle: .main)
    }

    static func comments(_ count: Int) -> String {
        String(localized: "feed.post.comments_count", defaultValue: "\(count) commentaires", bundle: .main)
    }

    /// « 2/5 » sur l'image : des chiffres, que chaque langue lit tels quels.
    static func pagePosition(_ page: Int, of count: Int) -> String {
        "\(page)/\(count)"
    }

    /// « Média 2 sur 5 » — les mots du carrousel du fil.
    static func slideshow(_ page: Int, of count: Int) -> String {
        String(format: String(localized: "feed.carousel.a11y.position", defaultValue: "Média %1$d sur %2$d", bundle: .main),
               page, count)
    }

    static func favorites(_ count: Int) -> String {
        String(localized: "contentCard.stat.favorites", defaultValue: "\(count) favoris", bundle: .main)
    }

    /// « Vu » : la passerelle dit que le lecteur a vu la publication.
    static var viewedByYou: String {
        String(localized: "message-detail.views.watched", defaultValue: "Vu", bundle: .main)
    }

    static var like: String {
        String(localized: "reels.action.like", defaultValue: "J'aime", bundle: .main)
    }

    static var favorite: String {
        String(localized: "action.favorite", defaultValue: "Favori", bundle: .main)
    }

    static var send: String {
        MessageActionVerb.forward.label
    }

    static var sendHint: String {
        String(localized: "a11y.feed.post.send.hint", defaultValue: "Envoie cette publication dans une conversation Meeshy", bundle: .main)
    }

    static var viewProfile: String {
        String(localized: "bubble.avatar.viewProfile", defaultValue: "Voir le profil", bundle: .main)
    }

    static var viewers: String {
        String(localized: "story.viewer.views.title", defaultValue: "Vues", bundle: .main)
    }

    static var likeFailure: String {
        String(localized: "feed.like.error", defaultValue: "Impossible d'aimer la publication", bundle: .main)
    }

    /// La carte se dit en une phrase (planche § 7.3) : « Publication de X. Texte.
    /// 1 234 vues, Vu ». Le j'aime et le favori se disent sur leurs boutons, avec
    /// leur chiffre et leur état ; les vues, qui ne se basculent pas, se disent ici.
    static func accessibilityLabel(for card: ContentCard, showsViews: Bool) -> String {
        let counters: [String?] = [
            showsViews ? views(card.stats.views) : nil,
            card.isViewedByMe == true ? viewedByYou : nil,
        ]
        let body = [card.moodEmoji, card.text].compactMap { $0 }.joined(separator: " ")
        let sentences: [String] = [
            byAuthor(card.kind, author: card.author.name),
            body,
            counters.compactMap { $0 }.joined(separator: ", "),
        ]
        return sentences.filter { !$0.isEmpty }.joined(separator: ". ")
    }
}
