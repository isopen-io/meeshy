import Foundation
import LibSignalClient

/// Ce qu'est devenu un signal de position en direct arrivé par une enveloppe par paire. Il est RÉGLÉ dans tous les
/// cas : la boîte des signaux n'en garde qu'une marque, jamais la distribution.
public enum E2EELiveLocationPairwiseReception: Equatable, Sendable {
    /// La clé est liée par le registre et sa distribution rangée sous son auteur : ses points s'ouvrent.
    case keyBound(LiveLocationKeyBinding)
    /// Le registre a refusé la clé : rien n'est rangé.
    case keyRefused(LiveLocationKeyRefusal)
    /// Le registre l'admettait, libsignal a refusé la distribution : rien n'est rangé.
    case keyUnprocessable
    /// Le partage de cet auteur est arrêté : ses clés sont effacées, ses points refusés.
    case stopped(LiveLocationAuthor, shareId: String)
    /// Un point arrivé par paire : il ne voyage que par la Sender Key.
    case wrongChannel
    /// Un signal de position en direct hors contrat.
    case invalidFields
}

/// L'interception des signaux de position en direct par paire, DANS la transaction du déchiffrement de l'enveloppe
/// (`E2EEEnvelopeOpener`), avant la boîte des signaux : une clé ne s'y range jamais en attente.
public protocol E2EELiveLocationPairwiseReceiving: Sendable {
    /// `nil` quand le clair n'est pas un signal de position en direct à sa place : l'ouverture ordinaire en décide.
    /// Lève seulement quand la base refuse : l'enveloppe attend alors, rien n'est décidé.
    func receive(
        _ plaintext: Data, from origin: E2EELiveLocationOrigin, in transaction: any E2EERecordTransaction
    ) throws -> E2EELiveLocationPairwiseReception?
}

/// LE RÉCEPTEUR des clés et des arrêts de position en direct (#24660, lot 3b-2). Une clé n'est traitée par libsignal
/// (`processSenderKeyDistributionMessage`) qu'APRÈS son admission par le registre (`LiveLocationKeyLedger`), et sous
/// l'auteur que libsignal vient d'authentifier par la session par paire (`origin`, que le lecteur confronte à
/// l'en-tête). Un arrêt efface les Sender Keys du partage de SON auteur, et de lui seul.
///
/// `onReception` est appelé DANS la transaction, avant sa validation : une transaction annulée rejoue la même
/// enveloppe au rattrapage, et la même réception se redit.
public final class E2EELiveLocationPairwiseReceiver: E2EELiveLocationPairwiseReceiving {
    private let ledger: any LiveLocationKeyLedgerProviding
    private let senderKeys: any E2EELiveLocationSenderKeysProviding
    private let onReception: @Sendable (E2EELiveLocationPairwiseReception) -> Void

    public init(
        ledger: any LiveLocationKeyLedgerProviding,
        senderKeys: any E2EELiveLocationSenderKeysProviding,
        onReception: @escaping @Sendable (E2EELiveLocationPairwiseReception) -> Void = { _ in }
    ) {
        self.ledger = ledger
        self.senderKeys = senderKeys
        self.onReception = onReception
    }

    public func receive(
        _ plaintext: Data, from origin: E2EELiveLocationOrigin, in transaction: any E2EERecordTransaction
    ) throws -> E2EELiveLocationPairwiseReception? {
        let reception: E2EELiveLocationPairwiseReception
        switch E2EELiveLocationReader.openPairwise(plaintext, from: origin) {
        case .other: return nil
        case .wrongChannel: reception = .wrongChannel
        case .invalidFields: reception = .invalidFields
        case .key(let key): reception = try receive(key, in: transaction)
        case .stop(let stop): reception = try receive(stop, in: transaction)
        }
        onReception(reception)
        return reception
    }

    private func receive(_ key: E2EELiveLocationKey, in transaction: any E2EERecordTransaction) throws -> E2EELiveLocationPairwiseReception {
        switch ledger.admitKey(key) {
        case .refused(let refusal):
            return .keyRefused(refusal)
        case .bound(let binding):
            do {
                try senderKeys.process(key, in: transaction)
            } catch is SignalError {
                return .keyUnprocessable
            }
            return .keyBound(binding)
        }
    }

    private func receive(_ stop: E2EELiveLocationStop, in transaction: any E2EERecordTransaction) throws -> E2EELiveLocationPairwiseReception {
        let author = LiveLocationAuthor(stop.header)
        switch ledger.admitStop(stop) {
        case .outsideContract:
            return .invalidFields
        case .stopped, .stoppedBeforeSeen:
            try senderKeys.forget(shareId: stop.shareId, of: author, in: transaction)
            return .stopped(author, shareId: stop.shareId)
        }
    }
}
