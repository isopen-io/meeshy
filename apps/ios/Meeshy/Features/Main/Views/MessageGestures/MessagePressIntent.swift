import Foundation

/// **Ouvrir le menu d'un message par un autre geste que l'appui long**
/// (#25118, #25301) : le double toucher et les actions VoiceOver « Actions du
/// message » et « Options de cette pièce ». Ils rejoignent le chemin unique de
/// l'appui long, qui calcule le cadre et applique ses gardes.
enum MessagePressIntent {

    /// Le clavier se baisse d'abord, comme à l'appui long : la surcouche du
    /// menu paraîtrait derrière lui.
    static func openMenu(_ body: () -> Void) {
        MessageMenuKeyboard.dismiss()
        body()
    }
}
