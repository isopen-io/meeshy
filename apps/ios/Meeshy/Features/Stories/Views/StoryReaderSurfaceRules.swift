import CoreGraphics
import Foundation

/// Quelles surfaces le lecteur a ouvertes PAR-DESSUS la story, et lesquelles
/// d'entre elles embarquent leur propre défilement. Fonctions pures des
/// drapeaux d'affichage que le lecteur tient : il les lit, elles décident.
enum StoryReaderSurfaceRules {

    /// Surfaces que le reader ouvre PAR-DESSUS la story : barre d'emojis, overlay de commentaires, sélecteurs plein écran.
    ///
    /// Elles ont toutes le même contrat (directive user 2026-07-25) : un toucher
    /// n'importe où les referme, et un changement de slide aussi. Sans ce
    /// contrat commun, chaque surface exigeait un geste différent — et taper à
    /// côté faisait avancer la story au lieu de la refermer.
    static func hasActiveFeature(
        showEmojiStrip: Bool,
        showFullEmojiPicker: Bool,
        showCommentsOverlay: Bool,
        showAudioTranscript: Bool
    ) -> Bool {
        showEmojiStrip || showFullEmojiPicker
            || showCommentsOverlay
            || showAudioTranscript
    }

    /// Sous-ensemble des surfaces du reader qui embarquent leur PROPRE
    /// `ScrollView` (liste de commentaires, sélecteur d'emojis plein écran). Le drag du lecteur est monté sur un ancêtre de
    /// toutes : quand l'`UIScrollView` de la surface emporte la séquence de
    /// touches, SwiftUI ne délivre JAMAIS le `onEnded` du drag — et la lecture
    /// restait gelée. Un geste NÉ dans l'une d'elles est donc rendu au scroll
    /// (cf. la garde de point de départ dans `unifiedDragGesture`), tandis
    /// qu'un geste né dans la story encore visible AU-DESSUS reste au drag
    /// parent, qui peut ainsi refermer la surface d'un glissement.
    ///
    /// Les surfaces NON scrollables (strip d'emojis, transcription) gardent, elles, le swipe de fermeture — c'est un simple
    /// bandeau, aucun recognizer concurrent ne peut voler le geste.
    /// **La légende dépliée en fait partie depuis #4831.** Son corpus est une
    /// `ScrollView` comme les autres, et elle a vécu HORS de cette liste tout le
    /// temps où elle a existé : un glissement pour lire faisait naviguer ou
    /// refermer.
    ///
    /// > Un mécanisme de cession qui ÉNUMÈRE ses ayants droit ne protège que ce
    /// > qu'on a pensé à y inscrire. Chaque surface défilante ajoutée après lui
    /// > naît hors de sa protection, et rien ne rougit — le mécanisme fait
    /// > exactement ce pour quoi il a été écrit.
    static func hasScrollableSurface(
        showCommentsOverlay: Bool,
        showFullEmojiPicker: Bool,
        isCaptionExpanded: Bool
    ) -> Bool {
        showCommentsOverlay || showFullEmojiPicker || isCaptionExpanded
    }

    /// Bord supérieur de la surface scrollable à opposer au point de départ du
    /// drag — `nil` quand il n'est pas connu, ce que la garde interprète comme
    /// « tout le geste revient à la surface » (fail-safe).
    ///
    /// LE SÉLECTEUR D'EMOJIS RESTE `nil` VOLONTAIREMENT : `EmojiFullPickerSheet`
    /// (MeeshyUI) rend un panneau bas-ancré dans une racine plein écran. Mesuré
    /// d'ici, il dirait « la surface commence en haut de l'écran ». Estimer sa
    /// hauteur dupliquerait des constantes d'un autre module, dont la dérive
    /// laisserait un geste né dans son `ScrollView` figer la lecture.
    static func effectiveScrollableSurfaceTopY(
        showFullEmojiPicker: Bool,
        measuredTopY: CGFloat?
    ) -> CGFloat? {
        if showFullEmojiPicker { return nil }
        return measuredTopY
    }
}
