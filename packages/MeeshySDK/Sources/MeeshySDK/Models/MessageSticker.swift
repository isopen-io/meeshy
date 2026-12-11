import Foundation

// MARK: - Message Sticker

/// **Ce qu'un sticker de CONVERSATION est** (#4823).
///
/// Un message peut porter un sticker : soit une décoration du composer de
/// story (un gabarit du `StickerTemplateCatalog`, ses emplacements FIGÉS et
/// son mouvement), soit un simple emoji. Le client envoie le PNG rendu comme
/// pièce jointe image ORDINAIRE — c'est elle que voit un lecteur qui ne sait
/// pas dessiner un gabarit — et, à côté, ce champ, qui dit ce que l'image
/// REPRÉSENTE pour qu'un lecteur capable le redessine en vectoriel et l'anime.
///
/// ## Pourquoi un type distinct de `StorySticker`
///
/// `StorySticker` est un OBJET DE SCÈNE : il porte une position, une échelle,
/// une fenêtre de temps, un ordre de profondeur. Rien de cela n'a de sens dans
/// une bulle de conversation, où le sticker EST le message. Réutiliser
/// `StorySticker` aurait transporté sur le fil des champs vides que le gateway
/// n'attend pas (`metadata.sticker` ne connaît que les quatre clés ci-dessous).
///
/// ## Le contrat du fil
///
/// ```json
/// { "templateId": "love.heart", "slots": { "caption": "Toi" },
///   "animation": "heartbeat", "emoji": "❤️" }
/// ```
///
/// Tout est optionnel ; un sticker n'est RENDABLE qu'avec un `templateId` OU un
/// `emoji` non vides (`isRenderable`). **Un `MessageSticker` décodé qui ne mérite
/// pas de voyager vaut ABSENT** : les consommateurs (`APIMessage`, `MeeshyMessage`,
/// la colonne GRDB) le ramènent à `nil` via `ifWireWorthy` — un sticker de
/// bibliothèque (`stickerId` seul) est GARDÉ, son image jointe le dessine (#10655),
/// et la bulle le tient pour absent s'il n'a rien à peindre. Un `animation` inconnu — publié par une version plus récente — se
/// décode en `nil` (le sticker reste, immobile), sur le patron de
/// `StorySticker`.
public struct MessageSticker: Codable, Equatable, Hashable, Sendable {

    /// Gabarit du `StickerTemplateCatalog`. `nil` ou vide = sticker emoji.
    public let templateId: String?
    /// Les valeurs FIGÉES des emplacements du gabarit — figées, donc tout
    /// lecteur voit ce que l'auteur a composé (cf. `StorySticker.slots`).
    public let slots: [String: String]
    /// Le mouvement de la décoration — `nil` = immobile.
    public let animation: StickerAnimation?
    /// L'emoji du sticker, ou le REPLI d'un gabarit pour un lecteur qui ne
    /// sait pas le dessiner (cf. `StickerTemplate.fallbackEmoji`).
    public let emoji: String?
    /// Le sticker de BIBLIOTHÈQUE (« Mes stickers ») d'où vient l'image jointe —
    /// un ObjectId (#7938, #9635). Il ne suffit jamais à RENDRE (la pièce jointe
    /// rend) : il dit seulement d'où vient le sticker, ce que la passerelle
    /// compte pour le défi « Envoyer N stickers ».
    public let stickerId: String?
    /// L'ADRESSE du sticker (#23147, `StickerReference`) : un message qui la porte part
    /// sans pièce jointe. Elle se LIT par la loi partagée (`StickerReference.read`) : une clé
    /// étrangère reste dehors, une référence illisible vaut absente sans faire tomber le
    /// descripteur. Les autres champs restent ce que lisent les clients d'avant la référence.
    public let ref: StickerReference?

    public init(templateId: String? = nil,
                slots: [String: String] = [:],
                animation: StickerAnimation? = nil,
                emoji: String? = nil,
                stickerId: String? = nil,
                ref: StickerReference? = nil) {
        self.templateId = templateId
        self.slots = slots
        self.animation = animation
        self.emoji = emoji
        self.stickerId = stickerId
        self.ref = ref
    }

    /// Un sticker de « Mes stickers » : seulement son identifiant de bibliothèque, quand c'est
    /// un ObjectId (24 hex) — un identifiant LOCAL (UUID d'un collage pas encore synchronisé)
    /// ne dit rien à la passerelle, qui refuserait le champ : `nil`, une image ordinaire.
    public static func library(_ id: String) -> MessageSticker? {
        let trimmed = id.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count == 24, trimmed.allSatisfy(\.isHexDigit) else { return nil }
        return MessageSticker(stickerId: trimmed.lowercased())
    }

    /// Ce qui mérite de VOYAGER : un sticker rendable, l'identifiant d'un sticker de bibliothèque, ou une
    /// RÉFÉRENCE — un message `sticker` n'a souvent qu'elle (#23147), et la perdre au décodage effacerait
    /// le sticker de la base comme de la bulle.
    public var ifWireWorthy: MessageSticker? {
        isRenderable || !(stickerId ?? "").isEmpty || ref != nil ? self : nil
    }

    /// `true` si `templateId` OU `emoji` est non vide — ce qu'un rendu peut
    /// peindre. Une chaîne vide compte comme absente : le fil peut porter
    /// `"templateId": ""` sans que cela désigne quoi que ce soit.
    public var isRenderable: Bool {
        !(templateId ?? "").isEmpty || !(displayedEmoji ?? "").isEmpty
    }

    /// `self` s'il est rendable, `nil` sinon — le site UNIQUE de la règle
    /// « non rendable ⇒ absent », pour que ses trois consommateurs ne la
    /// réécrivent pas chacun à leur façon.
    public var ifRenderable: MessageSticker? {
        isRenderable ? self : nil
    }

    /// Fabrique depuis un gabarit du catalogue : son id, les emplacements
    /// remplis à la pose, le mouvement avec lequel le gabarit se pose et son
    /// repli emoji — le même que `StorySticker.wireEmoji` sert à un lecteur
    /// ancien, pour qu'un sticker de conversation et sa jumelle de story
    /// dégradent de la même façon.
    public static func template(_ template: StickerTemplate,
                                slots: [String: String]) -> MessageSticker {
        MessageSticker(templateId: template.id,
                       slots: slots,
                       animation: template.animation,
                       emoji: template.fallbackEmoji)
    }

    /// Un sticker qui n'est qu'un emoji : son glyphe, que lit un ancien client,
    /// et sa référence quand le glyphe est un emoji (#23147).
    public static func emoji(_ emoji: String) -> MessageSticker {
        MessageSticker(emoji: emoji, ref: EmojiStickerRef(glyph: emoji).map(StickerReference.emoji))
    }

    /// Un sticker qui part PAR SA RÉFÉRENCE, et rien d'autre (#23147, décision #23141 § 9) : la passerelle refuse
    /// une référence de pack, de bibliothèque ou de fournisseur posée à côté d'un descripteur hérité. L'emoji garde
    /// son glyphe, que lit un ancien client.
    public static func byReference(_ ref: StickerReference) -> MessageSticker {
        if case .emoji(let emojiRef) = ref { return .emoji(emojiRef.glyph) }
        return MessageSticker(ref: ref)
    }

    /// Le type que déclare le message qui porte ce sticker : `sticker` pour une référence que la passerelle
    /// prouve (pack, bibliothèque, fournisseur), `nil` sinon — l'emoji et le descripteur hérité gardent le
    /// type du message.
    public var referenceMessageType: MeeshyMessage.MessageType? {
        switch ref {
        case .pack?, .user?, .provider?: return .sticker
        case .emoji?, nil: return nil
        }
    }

    /// Le descripteur hérité seul, sans la référence : ce qu'un TRANSFERT recopie (la passerelle ignore une
    /// référence de pack sur un transfert et y refuse celle d'un emoji, #23142).
    public var withoutReference: MessageSticker {
        MessageSticker(templateId: templateId, slots: slots, animation: animation, emoji: emoji, stickerId: stickerId)
    }

    /// Ce qu'un lecteur dessine pour l'emoji de ce sticker : la référence d'abord,
    /// le descripteur hérité sinon.
    public var displayedEmoji: String? {
        if case .emoji(let emojiRef)? = ref { return emojiRef.glyph }
        return emoji
    }

    enum CodingKeys: String, CodingKey {
        case templateId, slots, animation, emoji, stickerId, ref
    }

    /// Décodage TOLÉRANT : chaque clé est optionnelle, `slots` absent vaut
    /// `[:]`, et un nom d'animation inconnu vaut `nil` plutôt qu'une erreur —
    /// un sticker publié par une version plus récente doit s'afficher, immobile
    /// s'il le faut, jamais faire tomber le message qui le porte.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        templateId = try c.decodeIfPresent(String.self, forKey: .templateId)
        slots = try c.decodeIfPresent([String: String].self, forKey: .slots) ?? [:]
        animation = try c.decodeIfPresent(String.self, forKey: .animation)
            .flatMap(StickerAnimation.init(rawValue:))
        emoji = try c.decodeIfPresent(String.self, forKey: .emoji)
        stickerId = try? c.decodeIfPresent(String.self, forKey: .stickerId)
        ref = try? c.decodeIfPresent(StickerReference.self, forKey: .ref)
    }

    /// Encodage minimal : les `nil` sont omis et `slots` vide aussi — le corps
    /// envoyé est exactement ce que le schéma du gateway valide, sans `null`
    /// ni objet vide à interpréter.
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(templateId, forKey: .templateId)
        if !slots.isEmpty { try c.encode(slots, forKey: .slots) }
        try c.encodeIfPresent(animation?.rawValue, forKey: .animation)
        try c.encodeIfPresent(emoji, forKey: .emoji)
        try c.encodeIfPresent(stickerId, forKey: .stickerId)
        try c.encodeIfPresent(ref, forKey: .ref)
    }
}
