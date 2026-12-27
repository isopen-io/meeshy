import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Le filet de MES messages dans la rangée plate** (#25144, décision du
/// porteur). Une rangée plate n'a ni bulle ni alignement à droite : sans lui, un
/// fil Script ou Focal ne dit plus lesquels de ses messages sont les miens. Le
/// filet est une barre verticale à l'attaque de la rangée, dans l'ACCENT de la
/// conversation, qui reste continue sur toute la suite — `FocalRow` la pose avant
/// la respiration de tête de suite, donc elle traverse la marge entre deux
/// rangées d'une même suite et se coupe entre deux suites.
///
/// **Un décor, jamais un contrôle** : aucun toucher (`allowsHitTesting(false)` —
/// la rangée garde son appui long et son glissé jusqu'au bord de l'écran), rien
/// pour VoiceOver (« c'est moi » est déjà dans le libellé de la rangée,
/// `MessageAccessibilityLabelComposer`). Le filet suit l'opacité de la rangée :
/// un envoi qui attend de partir (0,7, `MessageSendLanding.dimsRow`) l'estompe
/// avec elle.
///
/// **Carré, pas arrondi** — à la différence du filet de citation
/// (`FocalQuoteRail`) : des extrémités arrondies pinceraient la barre à la
/// jonction de deux rangées, là où elle doit se lire d'un seul tenant.
///
/// **Pas dans les bulles** : le mode Bulles distingue déjà mes messages par
/// l'alignement et le fond de la bulle. Ce fichier n'est monté que par `FocalRow`.
struct FocalOwnMarker: View {
    /// Le hex de l'accent de la conversation (`FocalRowInput.accentHex`) —
    /// jamais une couleur écrite ici. Le nom `accentColor` est celui que la
    /// garde `check-accent-color-hardcoding` admet pour un hex d'accent.
    let accentColor: String

    var body: some View {
        Rectangle()
            .fill(Color(hex: accentColor))
            .frame(width: FocalMetrics.OwnMarker.width)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

    /// Le filet est-il celui de CETTE rangée ? Il faut que le message soit le
    /// mien ET qu'une rangée de message se dessine : un avis système n'a pas
    /// d'auteur, et la rangée d'un éphémère expiré ne dessine rien. Un message
    /// supprimé garde le sien : c'est encore MON message, la suppression retire
    /// son contenu et jamais qui parlait. Sur iOS, la loi de suite le range
    /// pourtant hors de toute suite (`MessageRowGrouping.candidate(of:)`, #24664,
    /// il compte comme un avis) : son filet est un segment à lui, coupé de part et
    /// d'autre, là où le web — qui le garde dans la suite — le prolonge.
    static func marks(_ content: BubbleContent) -> Bool {
        guard content.isMe else { return false }
        switch content.kind {
        case .standard, .viewOnceSealed, .viewOnceOpened, .deleted:
            return true
        case .ephemeralExpired, .system:
            return false
        }
    }
}
