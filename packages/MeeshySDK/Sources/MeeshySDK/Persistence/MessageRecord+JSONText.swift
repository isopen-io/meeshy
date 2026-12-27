import Foundation

/// Les blocs qu'un message porte en colonne TEXTE JSON (`locationJson`,
/// `stickerJson`, `trackedLinksJson`) : une seule façon de les écrire et de
/// les relire, chaque échec étant journalisé avec son champ et son message.
extension MessageRecord {
    static func encodeJSONText<T: Encodable>(_ value: T?, field: String, id: String) -> String? {
        value.flatMap { JSONEncoder().encodeOrLog($0, field: field, id: id) }
            .flatMap { String(data: $0, encoding: .utf8) }
    }

    /// La colonne `locationJson`, écrite partout par ici : un lieu fixe y porte sa preuve.
    public static func encodePlace(_ place: SharedPlace?, id: String) -> String? {
        encodeJSONText(place.map { StoredMessagePlace($0) }, field: "locationJson", id: id)
    }

    static func decodePlace(_ json: String?, id: String, decoder: JSONDecoder = JSONDecoder()) -> SharedPlace? {
        json.flatMap { $0.data(using: .utf8) }
            .flatMap { decoder.decodeOrLog(StoredMessagePlace.self, from: $0, field: "locationJson", id: id) }?.place
    }

    /// Le contour d'avatar servi avec l'auteur (#10713) : `.some(nil)` quand l'auteur est servi
    /// SANS contour (retiré), `nil` quand l'écho ne porte pas d'auteur — la ligne garde alors le sien.
    static func servedSenderRingJson(_ sender: APIMessageSender?, id: String) -> String?? {
        sender.map { encodeJSONText($0.profileDecor?.avatarRing, field: "senderRingJson", id: id) }
    }

    static func decodeJSONText<T: Decodable>(_ type: T.Type, _ json: String?, field: String, id: String) -> T? {
        json.flatMap { $0.data(using: .utf8) }
            .flatMap { JSONDecoder().decodeOrLog(type, from: $0, field: field, id: id) }
    }
}

/// Un lieu tel que sa ligne le garde. Rangé par une version d'avant cette preuve, il a pu arriver en direct sans que
/// rien ne le dise : il attend la prochaine lecture du message, au lieu de se dire fixe (#26614).
private struct StoredMessagePlace: Codable {
    private enum Proof: String, CodingKey { case isFixed }

    let place: SharedPlace

    init(_ place: SharedPlace) { self.place = place }

    init(from decoder: any Decoder) throws {
        let read = try SharedPlace(from: decoder)
        let isProven = try decoder.container(keyedBy: Proof.self).decodeIfPresent(Bool.self, forKey: .isFixed) ?? false
        place = read.isFixed && !isProven ? read.withHint(.unread) : read
    }

    func encode(to encoder: any Encoder) throws {
        try place.encode(to: encoder)
        guard place.isFixed else { return }
        var proof = encoder.container(keyedBy: Proof.self)
        try proof.encode(true, forKey: .isFixed)
    }
}
