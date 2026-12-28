import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - La légende d'une page SCÈNE, et sa traduction (#6709, #6504, #6280)
//
// Portée depuis `SocialSceneFullscreenView` quand la scène a rejoint la galerie.
// La légende d'une scène n'est pas celle d'une pièce jointe : elle a DEUX
// sources (`SceneCaption.Origin`) — la légende PROPRE du média de la scène, ou
// le texte du post en repli — et chacune se traduit pour elle-même. La marque de
// traduction se pose entre la légende et son invite.

/// **Tout ce qu'une page scène sait de sa publication** — un seul paramètre de
/// la galerie, `nil` hors d'un post.
///
/// Toutes les scènes d'un lot appartiennent au MÊME post : la galerie n'a donc
/// pas à résoudre un porteur par page, et le post qu'elle reçoit est celui que
/// l'hôte tient À JOUR pendant l'ouverture (traductions arrivées, #6560) — la
/// carte qui présente le plein écran est couverte, et ne relaie plus rien.
struct GallerySceneContext {
    let post: FeedPost
    let scenes: [String: GallerySceneItem]
    let captions: [String: GallerySceneCaption]
    /// Le Prisme servi au PLAYER — aux textes posés DANS la scène.
    let playerLanguages: [String]
}

/// **Une légende traduisible, dans la langue affichée, avec sa marque** (#26315) — la
/// légende d'une scène comme celle d'un média de publication.
///
/// Montée par la galerie avec `.id(pièce)` : la langue choisie appartient au
/// CONTENU affiché, et la page suivante porte un autre contenu — elle ne suit
/// donc pas le lecteur d'une page à l'autre.
struct GalleryCaptionBlock: View {
    let content: TranslatableContent
    let trackedLinks: [String: String]
    let validUsernames: Set<String>?
    let isExpanded: Bool
    let maxExpandedHeight: CGFloat
    let onToggle: () -> Void
    /// Le texte affiché, que VoiceOver lit aussi : une seule chaîne pour les deux (#4934).
    let onServe: (String) -> Void

    @StateObject private var translation = SocialTranslation()

    /// La marque posée entre la légende et « voir moins ». `nil` : rien à en dire, aucun emplacement vide.
    private var mark: AnyView? {
        guard translation.action(for: content) != .none else { return nil }
        return AnyView(SocialTranslationMark(content: content, translation: translation, tint: .white, statusInk: .white))
    }

    var body: some View {
        let caption = translation.text(of: content)
        MediaCaptionOverlay(
            caption: caption,
            isExpanded: isExpanded,
            horizontalInset: 16,
            maxExpandedHeight: maxExpandedHeight,
            // « JUSTE afficher le texte déplié avec effet ombre » — le voile du
            // composant masquerait la scène qu'on est venu regarder.
            dimsBackgroundWhenExpanded: false,
            accessory: mark,
            onToggle: onToggle
        ) { texte, taille in
            // #9075 — la légende d'une scène est un texte DU POST : ses adresses
            // s'ouvrent par la carte des liens suivis du post.
            MediaCaptionRichText(texte, size: taille, trackedLinks: trackedLinks, validUsernames: validUsernames)
                .modifier(SpokenLanguage(translation.version(of: content).language))
        }
        .padding(.vertical, MeeshySpacing.sm)
        .modifier(SocialTranslated(content: content, translation: translation, surface: .dark))
        .adaptiveOnChange(of: caption, initial: true) { _, served in onServe(served) }
    }
}
