import Foundation

/// **Les blocs déclarés d'un message, sous la forme dictionnaire du socket** — `location` et `sticker`, les
/// MÊMES clés que le corps REST (`SendMessageRequest`), pour que les deux transports produisent un message
/// indiscernable côté passerelle. Les champs nil et les `slots` vides sont omis plutôt qu'envoyés en `NSNull`
/// ou en objet vide.
///
/// Extrait de `MessageSocketManager` (hors budget de cohésion) quand l'envoi par référence (#23147) a dû y
/// ajouter la référence : le type ne grossit pas, la sérialisation vit ici.
public enum SocketMessageFields {

    /// Un `SharedPlace` dans la forme que valide `parseSharedPlace` : coordonnées obligatoires, textes optionnels.
    public static func location(_ place: SharedPlace) -> [String: Any] {
        var dict: [String: Any] = [
            "latitude": place.latitude,
            "longitude": place.longitude
        ]
        if let name = place.name { dict["name"] = name }
        if let address = place.address { dict["address"] = address }
        if let category = place.category { dict["category"] = category }
        return dict
    }

    /// La carte d'un partage en direct, à côté de `location` : la même clé et la même forme que le corps REST
    /// (`SendMessageRequest.liveLocation`). `nil` pour un lieu fixe.
    public static func liveLocation(_ place: SharedPlace) -> [String: Any]? {
        place.live.map { ["durationMinutes": $0.durationMinutes] }
    }

    /// Ce qu'un lieu met dans une charge socket : `location`, et `liveLocation` quand c'est une carte en direct.
    public static func placeFields(_ place: SharedPlace) -> [String: Any] {
        var fields: [String: Any] = ["location": location(place)]
        if let live = liveLocation(place) { fields["liveLocation"] = live }
        return fields
    }

    /// Un `MessageSticker` dans la forme que la passerelle range sous `metadata.sticker` (#4823). Une référence
    /// que la passerelle PROUVE (pack, bibliothèque, fournisseur) voyage sous `ref` (#23147) ; celle d'un emoji
    /// voyage par son glyphe, `emoji`, que la passerelle relit en référence.
    public static func sticker(_ sticker: MessageSticker) -> [String: Any] {
        var dict: [String: Any] = [:]
        if let templateId = sticker.templateId { dict["templateId"] = templateId }
        if !sticker.slots.isEmpty { dict["slots"] = sticker.slots }
        if let animation = sticker.animation { dict["animation"] = animation.rawValue }
        if let emoji = sticker.emoji { dict["emoji"] = emoji }
        if let stickerId = sticker.stickerId { dict["stickerId"] = stickerId }
        if sticker.referenceMessageType != nil, let ref = sticker.ref.flatMap(Self.reference) { dict["ref"] = ref }
        return dict
    }

    /// La référence telle que son encodeur l'écrit (`StickerReference.encode(to:)`), en dictionnaire.
    public static func reference(_ ref: StickerReference) -> [String: Any]? {
        guard let data = try? JSONEncoder().encode(ref) else { return nil }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }
}
