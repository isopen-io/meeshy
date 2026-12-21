import Foundation

/// Un objet JSON qui répète une clé n'a pas de sens commun aux trois lecteurs : `JSON.parse` garde la dernière
/// valeur, et rien ne garantit que `JSONDecoder` (deux implémentations selon la version d'iOS) ou kotlinx.serialization
/// gardent la même. Un même chiffré Sender Key, remis à tous les appareils, montrerait alors une position sur le web
/// et une autre sur l'iPhone (exigence 5 de l'audit du lot 3a, #24660). Le lecteur de la position en direct REFUSE
/// donc un clair qui répète une clé, à quelque niveau que ce soit : la réponse ne dépend plus du parseur.
///
/// Le parcours suppose un JSON déjà jugé bien formé (`E2EEPlaintextForm`) : il ne valide rien d'autre. Deux clés se
/// comparent après leurs échappements (`"l\u0061titude"` est `"latitude"`).
enum E2EEJSONDuplicateKeys {
    private static let quote = UInt8(ascii: "\"")
    private static let backslash = UInt8(ascii: "\\")
    private static let colon = UInt8(ascii: ":")
    private static let blanks: Set<UInt8> = [0x20, 0x09, 0x0A, 0x0D]

    static func appear(in plaintext: Data) -> Bool {
        let bytes = Array(plaintext)
        var containers: [Set<String>?] = []
        var index = 0
        while index < bytes.count {
            switch bytes[index] {
            case UInt8(ascii: "{"):
                containers.append(Set())
                index += 1
            case UInt8(ascii: "["):
                containers.append(nil)
                index += 1
            case UInt8(ascii: "}"), UInt8(ascii: "]"):
                _ = containers.popLast()
                index += 1
            case quote:
                let end = stringEnd(bytes, from: index)
                if isKey(bytes, after: end), case .some(.some(var keys)) = containers.last {
                    guard keys.insert(key(bytes[index..<end])).inserted else { return true }
                    containers[containers.count - 1] = keys
                }
                index = end
            default:
                index += 1
            }
        }
        return false
    }

    /// L'indice qui suit le guillemet fermant de la chaîne ouverte en `start`.
    private static func stringEnd(_ bytes: [UInt8], from start: Int) -> Int {
        var index = start + 1
        while index < bytes.count {
            if bytes[index] == backslash {
                index += 2
            } else if bytes[index] == quote {
                return index + 1
            } else {
                index += 1
            }
        }
        return bytes.count
    }

    private static func isKey(_ bytes: [UInt8], after end: Int) -> Bool {
        bytes[end...].first(where: { !blanks.contains($0) }) == colon
    }

    /// La clé (guillemets ôtés) une fois ses échappements lus ; sans échappement, ses octets suffisent.
    private static func key(_ literal: ArraySlice<UInt8>) -> String {
        let raw = String(decoding: literal.dropFirst().dropLast(), as: UTF8.self)
        guard literal.contains(backslash) else { return raw }
        let decoded = try? JSONSerialization.jsonObject(with: Data(literal), options: .fragmentsAllowed)
        return decoded as? String ?? raw
    }
}
