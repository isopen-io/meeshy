import Foundation
import LibSignalClient
import MeeshySDK
import os

private let liveLocationReceptionLog = MeeshyLog.logger(.e2ee, subsystem: .sdk)

public enum E2EELiveLocationPointReceptionRefusal: Equatable, Sendable {
    /// Le corps servi n'a pas la forme d'un `SenderKeyMessage` du palier (taille, octet de version, base64).
    case notASealedPoint
    /// Aucune clé liée à cette distribution pour l'émetteur DÉCLARÉ : un point d'un autre auteur, d'un partage arrêté
    /// ou expiré, ou dont la clé n'est pas (encore) arrivée.
    case unboundDistribution
    /// libsignal l'a refusé : signature d'un autre auteur, itération déjà vue (rejeu), chaîne inconnue.
    case undecryptable
    /// Le clair déchiffré n'est pas un point rempli, à sa place.
    case opening(E2EESealedLiveLocationPointRefusal)
    /// Le registre l'a refusé : séquence, fenêtre, horloge, partage d'un autre.
    case ledger(LiveLocationPointRefusal)
}

public enum E2EELiveLocationPointReception: Equatable, Sendable {
    case admitted(E2EELiveLocationPoint)
    case refused(E2EELiveLocationPointReceptionRefusal)
}

/// L'ouverture d'un point servi par `e2ee:live-location-point` (#24660, lot 3b-2), dans cet ordre : la forme du
/// `SenderKeyMessage`, le LIEN de sa distribution pour l'émetteur déclaré (`LiveLocationKeyLedger.binding`), le
/// déchiffrement libsignal sous la Sender Key de cet auteur (signature vérifiée), le lecteur du canal des points sous
/// l'auteur LIÉ, puis le registre (séquence, fenêtre, horloge). Aucun point n'est rangé : il s'affiche ou se perd.
/// Le premier point admis sous une époque efface les clés des époques plus anciennes de son partage (#25000).
///
/// Modèle de menace : serveur compromis qui rejoue, réordonne, déclare un autre émetteur ou change la conversation —
/// chacun de ces cas se refuse à une étape nommée, jamais par un point affiché.
public protocol E2EELiveLocationPointReceiving: Sendable {
    /// Lève seulement quand la base ou le verrou refusent : le point est perdu, le suivant le remplace.
    func receive(_ served: E2EELiveLocationPointServed) throws -> E2EELiveLocationPointReception
}

public final class E2EELiveLocationPointReceiver: E2EELiveLocationPointReceiving {
    private let ledger: any LiveLocationKeyLedgerProviding
    private let senderKeys: any E2EELiveLocationSenderKeysProviding

    public init(ledger: any LiveLocationKeyLedgerProviding, senderKeys: any E2EELiveLocationSenderKeysProviding) {
        self.ledger = ledger
        self.senderKeys = senderKeys
    }

    public func receive(_ served: E2EELiveLocationPointServed) throws -> E2EELiveLocationPointReception {
        guard let sealed = Self.sealedPoint(served.body),
              let message = try? SenderKeyMessage(bytes: sealed) else { return .refused(.notASealedPoint) }
        let author = LiveLocationAuthor(
            conversationId: served.conversationId, userId: served.senderUserId, deviceId: served.senderDeviceId
        )
        let distributionId = message.distributionId.uuidString.lowercased()
        guard let binding = ledger.binding(of: author, distributionId: distributionId) else {
            return .refused(.unboundDistribution)
        }
        let plaintext: Data
        do {
            plaintext = try senderKeys.open(sealed, from: binding.author)
        } catch is SignalError {
            return .refused(.undecryptable)
        }
        let origin = E2EELiveLocationOrigin(
            conversationId: binding.author.conversationId, senderUserId: binding.author.userId, senderDeviceId: binding.author.deviceId
        )
        switch E2EELiveLocationReader.openSealedPoint(plaintext, from: origin) {
        case .refused(let refusal):
            return .refused(.opening(refusal))
        case .admitted(let point):
            let verdict = ledger.admit(point, decryptedUnder: binding)
            if !verdict.superseded.isEmpty { forgetEpochs(before: binding) }
            switch verdict.admission {
            case .admitted(let admitted): return .admitted(admitted)
            case .refused(let refusal): return .refused(.ledger(refusal))
            }
        }
    }

    /// Le registre a délié ces époques : leurs clés s'effacent du coffre. Un échec du coffre ne perd pas le point admis ;
    /// le premier point de l'époque suivante efface de nouveau tout ce qui la précède.
    private func forgetEpochs(before binding: LiveLocationKeyBinding) {
        do {
            try senderKeys.forget(shareId: binding.shareId, of: binding.author, before: binding.epoch)
        } catch {
            let failure = String(reflecting: type(of: error))
            liveLocationReceptionLog.error("live-location: superseded epoch keys not erased (\(failure, privacy: .public))")
        }
    }

    /// Le `SenderKeyMessage` du palier : base64 standard, 592 à 672 octets, premier octet de version libsignal.
    static func sealedPoint(_ body: String) -> Data? {
        guard body.utf8.count <= sealedBodyMaxCharacters, let bytes = Data(base64Encoded: body),
              sealedBytes.contains(bytes.count), bytes.first == E2EELiveLocationContract.senderKeyVersionByte else { return nil }
        return bytes
    }

    /// `E2EE_LIVE_LOCATION_POINT_SEALED_BYTES` : le palier plus l'en-tête et la signature d'un `SenderKeyMessage`.
    static let sealedBytes = (E2EELiveLocationContract.paddedPointBytes + 80)...(E2EELiveLocationContract.paddedPointBytes + 160)
    /// `E2EE_LIVE_LOCATION_POINT_BODY_MAX`.
    static let sealedBodyMaxCharacters = 1024
}
