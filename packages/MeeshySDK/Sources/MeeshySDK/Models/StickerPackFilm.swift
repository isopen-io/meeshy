import Foundation

// MARK: - Le film d'un sticker de pack (#22860 passerelle, #22862 iOS)

/// **Le film qu'un créateur a déposé pour un sticker de son pack** —
/// `StickerPackItemFilm` du shared (`packages/shared/types/sticker-pack.ts`).
///
/// La passerelle a jugé l'animation par la loi du format ouvert
/// (`judgeStickerFilm`), l'a empaquetée en `.lottie`, et nomme le paquet par
/// l'empreinte de ses octets. Le client vérifie cette empreinte ENTIÈRE après
/// téléchargement : un film altéré ne se joue pas.
///
/// Fail-closed à la lecture, comme `isStickerPackFilm` : une empreinte mal
/// formée, une durée nulle, une boucle qui commence après la fin, ou une
/// adresse qui n'engage pas l'empreinte annoncée ne se lisent pas. Le sticker
/// reste alors l'image qu'il est déjà.
public struct StickerPackItemFilm: Codable, Hashable, Sendable {
    /// Le SHA-256 des octets du `.lottie`, en hexadécimal minuscule.
    public let sha256: String
    public let bytes: Int
    /// La durée du film, en images à trente par seconde.
    public let frames: Int
    /// L'image où la boucle commence. `0` : le film boucle en entier. Au-delà :
    /// ce qui précède est une ENTRÉE, jouée une seule fois.
    public let loopFrom: Int
    /// L'ancien chemin (`/attachments/file/*`), lisible avant la publication.
    public let fileUrl: String
    /// `<sha16>.lottie` dans le magasin adressé (`GET /api/v1/pack-assets/<src>`),
    /// annoncé une fois le pack publié.
    public let src: String?

    public init?(sha256: String, bytes: Int, frames: Int, loopFrom: Int, fileUrl: String = "", src: String? = nil) {
        guard PackAssetName.isHex(sha256, count: 64), bytes >= 0,
              frames > 0, loopFrom >= 0, loopFrom < frames else { return nil }
        if let src, src != "\(sha256.prefix(16)).lottie" { return nil }
        guard src != nil || !fileUrl.isEmpty else { return nil }
        self.sha256 = sha256
        self.bytes = bytes
        self.frames = frames
        self.loopFrom = loopFrom
        self.fileUrl = fileUrl
        self.src = src
    }

    enum CodingKeys: String, CodingKey { case sha256, bytes, frames, loopFrom, fileUrl, src }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let sha256 = try c.decode(String.self, forKey: .sha256)
        let bytes = try c.decode(Int.self, forKey: .bytes)
        let frames = try c.decode(Int.self, forKey: .frames)
        let loopFrom = try c.decode(Int.self, forKey: .loopFrom)
        let fileUrl = try c.decodeIfPresent(String.self, forKey: .fileUrl) ?? ""
        let src = try c.decodeIfPresent(String.self, forKey: .src)
        guard let film = StickerPackItemFilm(sha256: sha256, bytes: bytes, frames: frames,
                                             loopFrom: loopFrom, fileUrl: fileUrl, src: src) else {
            throw DecodingError.dataCorruptedError(forKey: .sha256, in: c,
                                                   debugDescription: "film de sticker mal formé")
        }
        self = film
    }

    /// Le nom du film sur l'appareil : son empreinte. Deux stickers qui
    /// partagent un film partagent son fichier.
    public var fileName: String { "\(sha256.prefix(16)).lottie" }
}
