import Foundation
import os
import SocketIO

/// Une charge `Encodable` émise comme dictionnaire Socket.IO.
///
/// Une conversion en échec se journalise : elle abandonnait l'émission en silence, et une position partagée ne quittait
/// jamais l'appareil sans que rien ne le dise.
enum SocketEncodedEmission {
    static func emit<P: Encodable>(_ payload: P, event: String, on socket: SocketIOClient?) {
        do {
            let data = try JSONEncoder().encode(payload)
            guard let dict = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                Logger.socket.error("\(event, privacy: .public) not emitted — payload is not a JSON object")
                return
            }
            socket?.emit(event, dict)
        } catch {
            Logger.socket.error("\(event, privacy: .public) not emitted — payload encode failed: \(error.localizedDescription, privacy: .public)")
        }
    }
}
