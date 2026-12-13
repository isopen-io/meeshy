import Foundation
import MeeshySDK
import MeeshyUI

/// **La décoration d'un MESSAGE, vue depuis la palette** (directive porteur
/// 2026-09-05 : « permettre de pouvoir ajouter dans favoris par long-press sur
/// les stickers dans les composers ET messages »).
///
/// ## Le pont, et pourquoi il est une RÈGLE et non deux lignes au site d'appel
///
/// Deux modèles décrivent la même chose sans se connaître :
///
/// | | ce qu'il porte | où il vit |
/// |---|---|---|
/// | `MessageSticker` | `templateId` · `slots` · `emoji` (repli) | ce qui a été ENVOYÉ |
/// | `StickerUsageEntry` | `kind` · `value` | ce que la palette RETIENT |
///
/// La traduction tient en trois lignes, et c'est justement pourquoi elle se
/// recopierait : le menu d'un message, la bulle, et demain la vue Focal la
/// referaient chacun. La ligne qui compte est la PRIORITÉ — un gabarit porte
/// AUSSI un emoji de repli (`StickerTemplate.fallbackEmoji`), donc lire l'emoji
/// en premier épinglerait « 📍 » là où l'auteur a envoyé une carte postale.
///
/// > C'est le même piège que le rendu : `FocalRow` documente que le bloc
/// > sticker doit passer AVANT l'emoji-only, « le repli servi à la place de la
/// > chose, alors que la chose est disponible ». La mémoire a exactement le
/// > même ordre à tenir, et rien ne l'aurait rappelé au second site.
nonisolated enum MessageStickerFavorite {

    /// **Ce qu'un message-sticker met en favori — `nil` si ce n'est pas un
    /// sticker.**
    ///
    /// `nil` gouverne l'ABSENCE de l'entrée de menu, pas son grisé : un message
    /// texte n'a pas de décoration à épingler, et une entrée inerte
    /// promettrait (loi 4).
    static func entry(for sticker: MessageSticker?) -> StickerUsageEntry? {
        guard let sticker else { return nil }
        // Un Mee s'épingle comme Mee (#9067) — jamais comme le gabarit
        // `mee.<id>`, que la feuille ne sait pas relire, ni comme son emoji.
        if let mee = MeeStickerCatalog.sticker(forTemplateID: sticker.templateId) { return .mee(mee) }
        // Un sticker du catalogue Meeshy (fusion comprise) s'épingle comme sa case de la feuille (#23235) : l'onglet
        // Favoris le relit parmi les stickers que l'hôte sert, et ignore sans le purger celui qui n'y est plus.
        if let catalogue = StickerCatalogueTemplate(templateId: sticker.templateId) {
            return .catalogue(templateId: catalogue.templateId)
        }
        // Le GABARIT d'abord : il porte aussi un emoji de repli, et le lire en
        // premier épinglerait le repli à la place de la chose.
        // Seul un gabarit du CATALOGUE s'épingle : la palette ne relit que lui.
        // Un `pack.<slug>.<clé>` ou un gabarit inconnu y serait un favori
        // invisible à jamais, et son emoji de repli ne le remplace pas (#10688).
        if let id = sticker.templateId, !id.isEmpty {
            return StickerTemplateCatalog.template(id: id) == nil ? nil : StickerUsageEntry(kind: .template, value: id)
        }
        guard let emoji = sticker.emoji, !emoji.isEmpty else { return nil }
        return .emoji(emoji)
    }

    /// **L'état à servir au menu — `nil` ⇒ pas d'entrée.**
    ///
    /// Le tri-état de `MessageMenuContext.stickerFavorite` se compose ici et
    /// pas au site d'appel : deux hôtes montent ce menu (`ConversationView` a
    /// DEUX constructions de contexte), et la question « est-ce un sticker, et
    /// est-il déjà épinglé ? » a une seule réponse.
    @MainActor
    static func state(for sticker: MessageSticker?,
                      in store: StickerUsageStore = .shared) -> Bool? {
        guard let entree = entry(for: sticker) else { return nil }
        return store.isFavorite(entree)
    }

    /// Épingle ou dépingle la décoration du message. Sans décoration, ne fait
    /// rien — le geste ne peut pas être offert dans ce cas, et un no-op ici est
    /// la ceinture de la règle qui l'en empêche.
    @MainActor
    static func toggle(for sticker: MessageSticker?,
                       in store: StickerUsageStore = .shared) {
        guard let entree = entry(for: sticker) else { return }
        store.toggleFavorite(entree)
    }

    /// **Le geste des menus** (#23113) : il relit la loi de sortie avant d'écrire, comme copier, enregistrer
    /// et partager (`MessageExitTransport`). Rend vrai quand la palette a changé.
    @MainActor
    @discardableResult
    static func toggle(of message: MeeshyMessage, in store: StickerUsageStore = .shared) -> Bool {
        guard ReceivedSticker.keeps(from: message), entry(for: message.sticker) != nil else { return false }
        toggle(for: message.sticker, in: store)
        return true
    }
}

/// Les mots du favori d'un sticker, partagés par la fiche et les trois menus.
nonisolated enum StickerFavoriteCopy {
    static var add: String {
        String(localized: "message.sticker.favorite.add", defaultValue: "Ajouter aux favoris", bundle: .main)
    }
    static var remove: String {
        String(localized: "message.sticker.favorite.remove", defaultValue: "Retirer des favoris", bundle: .main)
    }
}
