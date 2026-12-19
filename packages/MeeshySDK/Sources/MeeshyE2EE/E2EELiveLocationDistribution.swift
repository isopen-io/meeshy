import Foundation
import LibSignalClient

/// La clé d'une époque répète en clair le `distributionId` que porte déjà sa distribution. Le destinataire les
/// CONFRONTE après désérialisation (`SenderKeyDistributionMessage(bytes:)`, sans rien traiter ni ranger) : une clé dont
/// les deux diffèrent lierait un partage à une autre distribution que celle qu'elle remet — refusée.
///
/// La validité de la distribution (signature, chaîne) reste à `processSenderKeyDistributionMessage`, au lot qui la
/// range ; ici, seule l'identité est lue.
public enum E2EELiveLocationDistribution {
    public static func carries(_ key: E2EELiveLocationKey) -> Bool {
        guard let bytes = Data(base64Encoded: key.distribution),
              let message = try? SenderKeyDistributionMessage(bytes: bytes) else { return false }
        return message.distributionId.uuidString.lowercased() == key.distributionId
    }
}
