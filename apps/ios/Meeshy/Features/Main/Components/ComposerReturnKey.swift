import Foundation
import SwiftUI

/// **La touche RETOUR du clavier ENVOIE le message**.
///
/// > « Il faut transformer le clavier virtuel qui s'affiche lors de la réponse
/// > à un message. Le bouton à la ligne doit avoir la couleur primaire et doit
/// > permettre d'envoyer le message ! »
///
/// ## Pourquoi une RÈGLE, alors que `.onSubmit` existe
///
/// Le champ du composer est `TextField(text:axis: .vertical)` — c'est ce qui
/// lui permet de grandir jusqu'à cinq lignes. Sur cet axe, la touche Retour
/// **insère un saut de ligne** ; `.submitLabel(.send)` change son libellé et,
/// selon la version d'iOS, déclenche ou non `onSubmit`. Le comportement n'est
/// pas le même sur toute la plage servie (iOS 16 → 26).
///
/// > Un contrat qui varie avec la version du système ne se garde pas par un
/// > modificateur : il se garde par ce qu'on OBSERVE. Ce que le champ observe
/// > toujours, quelle que soit la version, c'est son propre texte.
///
/// La règle regarde donc la MUTATION du texte et répond à une seule question :
/// *ce saut de ligne vient-il d'un doigt sur la touche Retour ?*
///
/// ## Envoyer, ou aller à la ligne (#25938)
///
/// > « Entrée ne doit retourner à la ligne que lorsqu'il y a d'autres caractères
/// > que des caractères blancs après lui ! Sinon il envoie le message ! »
///
/// Un saut de ligne vient d'être tapé quand le texte a grandi d'EXACTEMENT un
/// caractère et compte un saut de plus. Il ENVOIE si rien, ou seulement des
/// blancs, ne le suit ; devant du texte, il reste un saut de ligne.
///
/// La croissance d'un seul caractère protège le collage : un extrait d'e-mail à
/// plusieurs lignes enverrait sinon le message sans que personne ne l'ait
/// demandé, et le destinataire l'aurait déjà vu.
///
/// > La direction de l'erreur est choisie : dans le doute, on NE PART PAS.
/// > Rater un envoi coûte une touche de plus ; envoyer par erreur coûte un
/// > message qu'on ne peut pas reprendre.
///
/// Un collage d'UN seul caractère « \n » reste indiscernable d'une frappe, et
/// c'est assumé : les deux ont la même intention lisible.
///
/// ## Pas d'appui long, pas de double retour (#5326)
///
/// Le clavier logiciel vit hors du processus de l'app et ne remonte aucun
/// événement de touche : un appui long y est identique à un appui court. Une
/// fenêtre « double retour rapide » retarderait CHAQUE envoi.
nonisolated enum ComposerReturnKey {

    /// **Ce changement de texte est-il un appui sur Retour qui ENVOIE ?** Pure :
    /// elle s'éprouve sans monter de champ.
    static func submits(previous: String, current: String, literalNewline: Bool = false) -> Bool {
        // Clavier MATÉRIEL (iPad) : Maj+Retour / Option+Retour est un saut de ligne voulu, jamais un envoi.
        guard !literalNewline, current.count == previous.count + 1,
              newlines(in: current) == newlines(in: previous) + 1 else { return false }
        return closingNewline(in: current) != nil
    }

    /// Même question quand le système annonce l'envoi (`onSubmit`) : il reste du texte après le curseur, donc rien
    /// ne part. Sans position connue (avant iOS 18), le curseur est tenu pour être à la fin.
    static func sendsFromCaret(in text: String, caret: (start: Int, end: Int)?) -> Bool {
        guard let caret else { return true }
        return text.dropFirst(caret.end).allSatisfy(\.isWhitespace)
    }

    /// Les modificateurs qui, sur un clavier matériel, font de Retour un saut de ligne.
    static func isLiteralNewline(shift: Bool, option: Bool) -> Bool { shift || option }

    /// Le texte sans le saut de ligne que la touche vient d'insérer ; un saut suivi de texte appartient à l'auteur.
    static func stripped(_ text: String) -> String {
        guard let newline = closingNewline(in: text) else { return text }
        return String(text[..<newline]) + String(text[text.index(after: newline)...])
    }

    /// Le dernier saut de ligne, si seuls des blancs le suivent.
    private static func closingNewline(in text: String) -> String.Index? {
        guard let last = text.lastIndex(of: "\n"),
              text[text.index(after: last)...].allSatisfy(\.isWhitespace) else { return nil }
        return last
    }

    private static func newlines(in text: String) -> Int { text.filter { $0 == "\n" }.count }
}

/// Note qu'un Retour MATÉRIEL porte Maj ou Option — le saut de ligne qu'il insère est voulu. iOS 17+ (`onKeyPress`) ;
/// avant, aucun événement de touche ne remonte et le modificateur n'ajoute rien.
struct HardwareReturnModifiers: ViewModifier {
    let onLiteralNewline: () -> Void

    func body(content: Content) -> some View {
        if #available(iOS 17.0, *) {
            content.onKeyPress(.return, phases: .down) { press in
                if ComposerReturnKey.isLiteralNewline(shift: press.modifiers.contains(.shift),
                                                      option: press.modifiers.contains(.option)) {
                    onLiteralNewline()
                }
                return .ignored
            }
        } else {
            content
        }
    }
}

/// Un relais par composer (`SceneActionRelay`) : l'action publiée reste la
/// même d'un rendu à l'autre, et envoie toujours avec la dernière fermeture.
struct PublishesComposerSend: ViewModifier {
    let send: () -> Void
    @State private var relay = SceneActionRelay()

    func body(content: Content) -> some View {
        relay.perform = send
        return content.focusedValue(\.meeshySendMessage, relay.action)
    }
}
