import MeeshySDK
import MeeshyUI

// MARK: - Un GIF de KLIPY part par sa référence (#23146, décision #23141 § 7)

/// **Choisir un GIF ou un sticker KLIPY envoie une `ProviderMediaRef`** — slug, titre, dimensions —, jamais son
/// fichier : KLIPY interdit de copier, relayer ou réhéberger ses médias, et chaque destinataire le résout chez
/// lui (`KlipyRefResolver`). Le choix suit le chemin de TOUTE référence (`StickerSheetDestination.onReference`) :
/// la conversation l'envoie en message `sticker` sans pièce jointe, le commentaire en commentaire sticker, la
/// scène le pose en `StorySticker.ref`. Le signalement d'envoi que KLIPY exige part ensuite, depuis la puce
/// (`StickerGifFeed.pick`).
///
/// Une destination qui ne reçoit pas de référence — une conversation chiffrée, que la passerelle refuserait en
/// clair — n'a pas de puce GIF : la fonction est absente, jamais grisée (#22989).
enum KlipyReferencePick {

    /// Le choix d'un média, ou `nil` s'il ne s'envoie pas (slug hors grammaire).
    static func pick(for media: KlipyMedia) -> StickerReferencePick? {
        ProviderMediaRef(klipy: media).map { StickerReferencePick(reference: .provider($0)) }
    }

    /// La puce GIF de la feuille : servie avec une clé KLIPY ET une destination qui reçoit les références.
    static func shelf(client: (any KlipySearching)?,
                      onReference: ((StickerReferencePick) -> Void)?) -> StickerGifShelf? {
        guard let client, let onReference else { return nil }
        return KlipyAvailability.shelf(client: client) { media in
            guard let chosen = pick(for: media) else { return }
            onReference(chosen)
        }
    }

    /// La puce GIF du tiroir : la même loi que la feuille.
    static func offersGif(client: (any KlipySearching)?, drawer: StickerSheetDestination?) -> Bool {
        client != nil && drawer?.onReference != nil
    }
}
