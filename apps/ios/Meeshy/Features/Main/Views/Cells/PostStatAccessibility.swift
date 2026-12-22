import Foundation

/// La source unique des libellés « N j'aime / N commentaires / N réponses » du
/// fil. Chaque clé (`feed.post.stat.*`) porte une
/// `variations.plural` complète — 2 formes dans les 6 locales latines, **6 en
/// arabe** — donc l'accord est celui du CATALOGUE, jamais du code.
///
/// ## Ce n'est pas un pis-aller réservé à UIKit
///
/// Les anciennes cellules UIKit du fil (retirées avec #15994, jamais
/// instanciées) posaient ces chaînes en `accessibilityLabel` — un bouton qui
/// n'affiche que le nombre nu (« 5 ») s'annonce sinon « 5, bouton » sans dire
/// de quoi. Mais les écrans SwiftUI du fil rendaient les MÊMES compteurs par **quatre clés plates**
/// (`a11y.feed.post.like.value`, `a11y.comment.replies.count`,
/// `feed.post.comment.replies_count`, `a11y.comment.show_replies`), qui gravaient
/// « %d réponses » : « **1 réponses** » en français, « **1 replies** » en
/// anglais — l'une VISIBLE à l'écran (`FeedPostCard`). Une clé plate ne peut pas
/// accorder ; l'arabe n'en recevait jamais qu'une forme sur six. 240i les a
/// toutes rebranchées ici. L'AGA inline `^[…](inflect: true)` reste proscrite
/// (cf. `ExplicitPluralLabelTests`) : sans entrée catalogue, le markup fuit en
/// brut sur iOS 18.x — mais ces entrées existent, ce sont ces `variations.plural`.
///
/// `bundle` et `locale` sont des paramètres plutôt que des valeurs en dur, pour
/// une raison de testabilité — et ils vont par PAIRE :
///   - `bundle` choisit la TABLE de traduction (`en.lproj` / `fr.lproj`) ;
///   - `locale` choisit la RÈGLE DE PLURIEL appliquée à cette table.
/// Les fixer séparément ne suffit pas : avec la seule table anglaise et un
/// simulateur français, `likesLabel(0)` rend « 0 like » (le français range 0
/// dans le singulier) au lieu de « 0 likes ». Sans les fixer du tout, le test
/// juge la langue du SIMULATEUR — vert en local (fr), rouge en CI (en).
enum PostStatAccessibility {
    static func likesLabel(_ count: Int,
                           bundle: Bundle = .main,
                           locale: Locale = .current) -> String {
        String(
            localized: "feed.post.stat.likes",
            defaultValue: "\(count) \(count == 1 ? "like" : "likes")",
            bundle: bundle,
            locale: locale
        )
    }

    static func commentsLabel(_ count: Int,
                              bundle: Bundle = .main,
                              locale: Locale = .current) -> String {
        String(
            localized: "feed.post.stat.comments",
            defaultValue: "\(count) \(count == 1 ? "comment" : "comments")",
            bundle: bundle,
            locale: locale
        )
    }

    static func repliesLabel(_ count: Int,
                             bundle: Bundle = .main,
                             locale: Locale = .current) -> String {
        String(
            localized: "feed.post.stat.replies",
            defaultValue: "\(count) \(count == 1 ? "reply" : "replies")",
            bundle: bundle,
            locale: locale
        )
    }

    /// Le texte VISIBLE du lien sous l'aperçu (#21859) : sans le nombre, que la
    /// bulle de la rangée d'actions écrit déjà.
    static func viewCommentsLinkText(bundle: Bundle = .main,
                                     locale: Locale = .current) -> String {
        String(
            localized: "feed.post.view_comments.link",
            defaultValue: "Voir les commentaires",
            bundle: bundle,
            locale: locale
        )
    }

    /// Le nom ACCESSIBLE du même lien (#14324) : « Voir le commentaire » pour un
    /// seul, « Voir les N commentaires » au-delà.
    static func viewCommentsLabel(_ count: Int,
                                  bundle: Bundle = .main,
                                  locale: Locale = .current) -> String {
        String(
            localized: "feed.post.view_comments",
            defaultValue: "Voir les \(count) commentaires",
            bundle: bundle,
            locale: locale
        )
    }
}
