import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

extension FeedPostCard {
    /// Document canvas v3 PROPRE au post (Task E3) — distinct du canvas d'un
    /// REPOST de story (`isStoryRepost`), qui reste rendu par
    /// `StoryRepostEmbedCell` (hors périmètre E3). Les DEUX écrivains émettent
    /// désormais du v3 natif en production : `StoryEffects.encode(to:)` passe
    /// TOUJOURS par `CanvasV3(migrating:)` (`StoryModels.swift:1889-1890`) côté
    /// iOS, et le composer web construit `{ v: 3, scenes: [...] }` directement
    /// (`StoryComposer.tsx:288`). `X-Canvas-Caps: 3` est posé depuis
    /// `cf05538d9` (`ClientInfoProvider.swift:77`), donc le
    /// gateway sert ce v3 natif au lieu de la sentinelle. `nil` reste le cas
    /// d'un post SANS storyEffects (post média simple, sans canvas).
    var cardSceneDocument: CanvasV3? { post.storyEffects?.canvasV3 }

    /// La scène du post se rend chez elle — `PostSceneCard` +
    /// `PostSceneCardContainer` (`FeedSceneAutoplay.swift`), qui portent aussi
    /// celle d'une story repartagée. Les deux surfaces obéissent à la MÊME loi que les réels: le viewport élit celle qui joue,
    /// une seule à la fois, muette, et un appel les tait toutes.
    ///
    /// L'extraction n'était pas un choix de style : ce fichier est en dette de
    /// taille (liste `legacyOverBudget`), et la directive interdit d'ajouter à
    /// un fichier hors budget avant d'en avoir extrait. La découpe suit la
    /// responsabilité — ce qui LIT une scène quitte ce qui compose une carte.

    /// VoiceOver label pour la scène de carte — même convention que
    /// `mediaAccessibilityLabel` (attribution à l'auteur).
    var cardSceneAccessibilityLabel: String {
        let attribution = String(
            format: String(localized: "a11y.feed.post.scene",
                           defaultValue: "Scène partagée par %@", bundle: .main),
            post.author)
        // **La légende ENTRE dans le libellé**.
        //
        // La carte est un élément unique (`accessibilityElement(children:
        // .ignore)`) : tout ce qu'on peint DEDANS — dont la surimpression de
        // légende posée le même jour — disparaît de l'arbre. VoiceOver
        // annonçait « Scène partagée par Demo » et taisait le texte que
        // l'auteur avait écrit pour décrire son image.
        //
        // > **Un `overlay` posé sur un élément qui ignore ses enfants est
        // > peint pour l'œil et muet pour l'oreille.** Le défaut ne se voit
        // > pas — la couche s'affiche —, et il ne se lit pas non plus : les
        // > deux modificateurs sont justes séparément, c'est leur ORDRE qui
        // > décide. Trouvé en cherchant la légende dans l'arbre pour la
        // > vérifier à l'écran ; sans ce détour, elle serait restée inaudible.
        //
        // La légende ENTIÈRE est servie ici, pas sa version abrégée : les
        // vingt mots sont une contrainte de PLACE, et l'oreille n'en a pas.
        guard let caption = cardSceneCaption?
            .trimmingCharacters(in: .whitespacesAndNewlines), !caption.isEmpty
        else { return attribution }
        return "\(attribution). \(caption)"
    }

    /// **Le média que le plein écran doit ouvrir sur une carte de SCÈNE.**
    ///
    /// Le premier visuel du post — celui que la scène montre. `nil` quand la
    /// scène n'a aucun média (un canvas de texte, de dessin ou de stickers) :
    /// il n'y a alors rien à agrandir, et le geste retombe sur l'ouverture de
    /// la publication plutôt que de ne rien faire.
    var cardSceneFullscreenMedia: FeedMedia? {
        post.media.first { $0.type == .image || $0.type == .video }
    }

    /// **La légende que la carte de scène affiche** — celle du média que la scène
    /// montre, servie par le Prisme et le MÊME juge que le fil (`SocialMediaCaption`),
    /// jamais le texte du post : celui-ci est déjà rendu au-dessus de la carte.
    var cardSceneCaption: String? {
        guard let cardSceneDocument else {
            return cardSceneFullscreenMedia?.resolvedCaption(preferredLanguages: ReaderPrism.displayed(for: AuthManager.shared.currentUser, as: .post)) }
        return SceneCaption.resolve(sceneIndex: 0, in: cardSceneDocument, post: post,
                                    carrierFallback: false, preferredLanguages: ReaderPrism.displayed(for: AuthManager.shared.currentUser, as: .post))
    }

    /// **Ce qui décide du plein écran est la SCÈNE, jamais le média** (dans le lot qui a introduit le plein écran de scène).
    ///
    /// La première écriture demandait « ce post a-t-il une image à agrandir ? »
    /// — hérité du temps où le plein écran feuilletait des médias. Depuis que
    /// le player rejoue le canvas, la question est « ce post a-t-il une scène à
    /// rejouer ? », et les deux divergent sur exactement les cas que le porteur
    /// demande d'éprouver : un canvas de TEXTE, de DESSIN, de STICKERS, ou à
    /// fond de COULEUR n'a aucun média — et se peint pourtant parfaitement.
    ///
    /// > **Un correctif qui change la NATURE d'une destination doit relire la
    /// > condition qui y mène.** La route neuve savait rendre une scène sans
    /// > média ; la porte, restée sur l'ancienne question, n'y menait pas. Rien
    /// > ne rougissait : le repli sur le détail est un comportement licite, et
    /// > c'est ce qui rend l'écart invisible.
    var cardSceneOpensFullscreen: Bool {
        SocialFullscreenRoute.scene(of: post) != nil || cardSceneFullscreenMedia != nil
    }

    /// L'indice VoiceOver DIT ce que le doigt fait — et il change avec lui.
    var cardSceneOpenHint: String {
        cardSceneOpensFullscreen
            ? String(localized: "a11y.feed.scene.fullscreen.hint",
                     defaultValue: "Touche deux fois pour voir en plein écran", bundle: .main)
            : String(localized: "a11y.feed.post.open.hint",
                     defaultValue: "Touche deux fois pour ouvrir la publication", bundle: .main)
    }
}
