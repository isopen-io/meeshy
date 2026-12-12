import Foundation
import MeeshySDK
import MeeshyUI

/// **LE TEXTE D'UN STICKER, POUR QUE SON IMAGE LE PORTE** (#6377).
///
/// Un sticker envoyé en conversation part comme un PNG : le fil ne reçoit
/// qu'une image, et `MeeshyMessageAttachment.alt` / `.caption` restaient vides
/// — alors que les deux champs existent depuis toujours et que le texte est là,
/// dans le `MessageSticker` que le même appel transporte.
///
/// > Le texte n'était pas absent : il n'était pas RELIÉ.
///
/// Ce que cela coûtait : un lecteur d'écran annonçait « image », une bannière
/// de notification ne montrait rien, et une recherche dans le fil ne pouvait
/// pas retrouver un sticker par ce qu'il DIT.
///
/// La loi est PURE et `nonisolated` : elle ne connaît ni vue ni réseau, et ses
/// cas se vérifient sans simulateur.
nonisolated enum StickerAltText {

    /// Le texte que l'image MONTRE, ou `nil` s'il n'y a rien à décrire.
    ///
    /// **`nil`, jamais `""`.** Une chaîne vide posée en `alt` ANNONCE une
    /// description qui n'existe pas : un lecteur d'écran la lit comme un champ
    /// présent mais muet, ce qui est pire que l'absence, laquelle le laisse
    /// retomber sur ses propres heuristiques.
    static func describe(_ sticker: MessageSticker) -> String? {
        // Un sticker par référence ne retombe jamais sur un `emoji` hérité écrit en mots : la passerelle y projette
        // l'alt d'un sticker de bibliothèque (≤ 16 caractères), texte d'un utilisateur. Seul un emoji passe.
        if let ref = sticker.ref {
            return describe(ref) ?? onlyEmoji(sticker.emoji)
        }
        if let mee = MeeStickerCatalog.sticker(forTemplateID: sticker.templateId) {
            return mee.title
        }
        let valeurs = orderedValues(of: sticker)
        if !valeurs.isEmpty { return valeurs.joined(separator: " ") }
        let emoji = (sticker.emoji ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return emoji.isEmpty ? nil : emoji
    }

    /// **Un sticker par sa RÉFÉRENCE** (#23147) : les textes de ses zones, dans l'ordre de leurs clés, sinon
    /// l'emoji que la référence peut montrer hors de sa vue (`StickerReference.emojiAlt`, la règle de la
    /// bannière). Le texte alternatif d'un sticker de bibliothèque reste dans sa vue : `nil`.
    static func describe(_ ref: StickerReference) -> String? {
        let slots = referenceSlots(ref)
        return slots.isEmpty ? ref.emojiAlt : slots.joined(separator: " ")
    }

    /// Le texte s'il n'est qu'un emoji (la clé d'un emoji le lit), sans ses blancs de bord.
    private static func onlyEmoji(_ text: String?) -> String? {
        let trimmed = (text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return EmojiStickerRef.key(forGlyph: trimmed) == nil ? nil : trimmed
    }

    /// Les textes non vides des zones d'un item de pack, dans l'ordre STABLE de leurs clés.
    private static func referenceSlots(_ ref: StickerReference) -> [String] {
        guard case .pack(let pack) = ref else { return [] }
        return pack.slots.keys.sorted().compactMap { key in
            let value = (pack.slots[key] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            return value.isEmpty ? nil : value
        }
    }

    /// Les valeurs des emplacements, DANS L'ORDRE OÙ L'IMAGE LES MONTRE.
    ///
    /// `MessageSticker.slots` est un DICTIONNAIRE : son ordre d'itération n'est
    /// pas garanti et change d'une exécution à l'autre. L'ordre d'affichage,
    /// lui, est celui de `StickerTemplate.slots`, un TABLEAU. Lire le
    /// dictionnaire tel quel donnerait, pour une même image, une légende dont
    /// les mots changent de place entre deux lancements — un défaut qui ne se
    /// voit qu'au hasard des exécutions, donc presque jamais en revue.
    ///
    /// Gabarit INCONNU de ce binaire — publié par une version plus récente : on
    /// ne peut pas suivre un ordre qu'on ignore, alors on prend les clés
    /// TRIÉES. C'est arbitraire, mais STABLE, et la stabilité est ce qui compte
    /// ici : deux légendes différentes pour la même image seraient pires qu'un
    /// ordre imparfait.
    private static func orderedValues(of sticker: MessageSticker) -> [String] {
        let propre: (String) -> String? = { brut in
            let v = brut.trimmingCharacters(in: .whitespacesAndNewlines)
            return v.isEmpty ? nil : v
        }
        guard let id = sticker.templateId, !id.isEmpty else { return [] }

        if let gabarit = StickerTemplateCatalog.template(id: id) {
            // L'ordre du catalogue. Un emplacement non rempli est SAUTÉ, jamais
            // rendu par une chaîne vide : sinon la jointure produirait un
            // double espace ou un séparateur orphelin.
            return gabarit.slots.compactMap { slot in sticker.slots[slot.name].flatMap(propre) }
        }
        return sticker.slots.keys.sorted().compactMap { sticker.slots[$0].flatMap(propre) }
    }
}
