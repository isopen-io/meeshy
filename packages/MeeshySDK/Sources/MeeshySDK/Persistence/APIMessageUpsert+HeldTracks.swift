import Foundation

/// **Une fenêtre filtrée par `?languages=` ne dit rien des pistes qu'elle ne porte pas (#26651).**
///
/// Les pièces se remplacent en bloc : sans ceci, la piste d'une langue demandée au toucher quittait l'appareil au
/// premier rafraîchissement. Une piste détenue reste donc attachée à SA pièce, tant que la passerelle en sert encore la
/// même transcription. Une transcription absente ou réécrite — vue unique consommée, pièce expirée ou effacée,
/// nouvelle transcription — n'en garde aucune. Une page qui ne change rien rend la colonne telle quelle : la ligne ne
/// se réécrit pas.
extension APIMessageUpsert {

    static func attachmentsJson(_ served: Data?, keepingTracksOf held: Data?, id: String) -> Data? {
        guard let served else { return held }
        guard let held, held != served, held.range(of: Data("\"audioTranslations\"".utf8)) != nil,
              let heldPieces = try? JSONDecoder().decode([MeeshyMessageAttachment].self, from: held),
              let servedPieces = try? JSONDecoder().decode([MeeshyMessageAttachment].self, from: served)
        else { return served }
        let heldById = Dictionary(heldPieces.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let carried = servedPieces.map { piece in
            heldById[piece.id].flatMap { tracksOnlyHeld(by: $0, beside: piece) }
        }
        guard carried.contains(where: { $0 != nil }) else { return served }
        let merged = zip(servedPieces, carried).map { piece, tracks -> MeeshyMessageAttachment in
            guard let tracks else { return piece }
            var kept = piece
            kept.audioTranslations = tracks.merging(piece.audioTranslations ?? [:]) { _, fresh in fresh }
            return kept
        }
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        guard let settled = encoder.encodeOrLog(merged, field: "attachmentsJson", id: id) else { return served }
        return settled == (try? encoder.encode(heldPieces)) ? held : settled
    }

    private static func tracksOnlyHeld(
        by held: MeeshyMessageAttachment, beside served: MeeshyMessageAttachment
    ) -> [String: MeeshyMessageAttachment.EmbeddedAudioTranslation]? {
        guard let spoken = served.transcription?.text, spoken == held.transcription?.text else { return nil }
        let servedLanguages = Set((served.audioTranslations ?? [:]).keys)
        let missing = (held.audioTranslations ?? [:]).filter { !servedLanguages.contains($0.key) }
        return missing.isEmpty ? nil : missing
    }
}
