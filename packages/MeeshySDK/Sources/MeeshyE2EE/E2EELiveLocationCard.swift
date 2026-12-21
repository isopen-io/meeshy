import Foundation

/// LA CARTE d'une position en direct chiffrée (#24660, lot 1) : dans une conversation `e2ee`, la carte du fil est un
/// MESSAGE scellé dont le contenu porte `liveLocation`, et `text` sert de repli à un lecteur antérieur
/// (« 📍 Position en direct · 1 h »). Elle ne porte AUCUNE coordonnée : les points voyagent en signaux.
///
/// Lecture TOLÉRANTE, comme le sticker : une carte hors contrat, ou dont la fin ne tient pas sa durée, tombe et le
/// message se lit par son texte. Copiée champ par champ : une clé étrangère (une coordonnée glissée dedans) reste
/// dehors. Contrat : `packages/shared/types/e2ee-live-location-card.ts`.
public struct E2EELiveLocationCard: Codable, Hashable, Sendable {
    /// La plus longue durée d'un partage, en minutes.
    public static let maxDurationMinutes = 480

    public let shareId: String
    public let durationMinutes: Int
    /// La fin du partage, horloge de l'expéditeur, en millisecondes depuis 1970.
    public let expiresAt: Int64

    public init(shareId: String, durationMinutes: Int, expiresAt: Int64) {
        self.shareId = shareId
        self.durationMinutes = durationMinutes
        self.expiresAt = expiresAt
    }

    /// La carte tient-elle son contrat pour un message envoyé à `sentAt` (même horloge) ? Sa fin suit l'envoi d'au
    /// plus la durée annoncée, à la tolérance près : une carte « 1 h » ne reste pas en direct pour toujours.
    public func fits(sentAt: Int64) -> Bool {
        guard E2EELiveLocationContract.isShareId(shareId),
              (1...Self.maxDurationMinutes).contains(durationMinutes),
              E2EELiveLocationContract.isEpochMs(expiresAt), expiresAt > sentAt else { return false }
        let (gap, overflow) = expiresAt.subtractingReportingOverflow(sentAt)
        return !overflow && gap <= Int64(durationMinutes) * 60_000 + E2EELiveLocationContract.clockToleranceMs
    }

    private enum CodingKeys: String, CodingKey {
        case shareId, durationMinutes, expiresAt
    }
}
