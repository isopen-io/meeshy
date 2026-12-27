import Foundation
import SocketIO

/// La configuration du transport Socket.IO des gestionnaires de socket, en UN
/// seul endroit.
///
/// Elle est sortie de `MessageSocketManager` au lot #16750, et pas pour gagner
/// des lignes : le gestionnaire en portait DEUX copies — celle d'un inscrit et
/// celle d'un invité de lien partagé — qui ne différaient que par leurs
/// EN-TÊTES, et une option ajoutée à une copie manquait silencieusement à
/// l'autre. Le socket SOCIAL en gardait une troisième jusqu'à #26648 : il passe
/// ici lui aussi, sinon le WebSocket d'abord n'aurait valu que pour la moitié
/// des deux poignées de main d'un retour au premier plan.
///
/// Ce que ce type ne décide PAS : ce qui voyage à la poignée de main. Les
/// en-têtes sont un PARAMÈTRE, dérivé du credential par l'appelant
/// (`MeeshyRequestCredential` est la porte de « sous quel en-tête ? »), et la
/// charge de `connect` reste au gestionnaire — un inscrit en pose une
/// (`ClientInfoProvider.socketAuthPayload()`), un invité non.
enum SocketTransportFactory {
    static func make(url: URL, headers: [String: String], mode: SocketTransportMode) -> SocketManager {
        return SocketManager(socketURL: url, config: [
            .log(false),
            .handleQueue(.main),
            // CALL-FIX — jamais `.forcePolling(true)` : chaque relève sous la charge CPU de WebRTC
            // remontait en « transport close » à la passerelle et tuait la signalisation d'appel.
            //
            // #26648 — WebSocket D'ABORD : une seule poignée de main au lieu du long-polling suivi d'une
            // montée. Un réseau qui casse le WebSocket (proxy TLS-inspectant, portail captif) garde son
            // temps réel : `SocketTransportOpening` surveille l'ouverture et fait rebâtir ce transport en
            // `.pollingFirst` après un délai sans réponse — le repli que P4-1 posait en condition.
            .forceWebsockets(mode == .webSocket),
            // Le jeton de SESSION voyage AVEC le JWT (#4213).
            //
            // Un socket inscrit s'authentifiait au JWT seul, et le serveur
            // n'avait donc aucun moyen de dire quel socket appartient à quelle
            // session : révoquer une session passait la ligne à
            // `isValid: false` et cet appareil continuait de tout recevoir —
            // `message:new`, `conversation:updated` — indéfiniment, un socket
            // n'étant authentifié qu'une fois, au connect, et jamais revérifié.
            //
            // En EN-TÊTE, comme le JWT et comme les appels REST : le serveur le
            // lit par `extractSessionToken`, qui accepte l'en-tête
            // `x-session-token` aussi bien que `handshake.auth`.
            .extraHeaders(headers),
            .reconnects(true),
            .reconnectWait(1),
            .reconnectWaitMax(16),
            .reconnectAttempts(-1),
            // Deux vérifications du serveur, une par transport : l'`URLSession` du long-polling, et la
            // connexion TLS que Starscream ouvre pour le WebSocket (`SocketServerTrust`).
            .sessionDelegate(CertificatePinningDelegate()),
            .security(SocketServerTrust()),
            // BW-IOS-01 — negocie l'extension `permessage-deflate`. Le gateway
            // l'annonce depuis toujours (`perMessageDeflate`, seuil 256 o) mais
            // Starscream ne pose l'en-tete d'extension que si le manager le
            // demande : sans ce drapeau, TOUTES les trames iOS voyageaient non
            // compressees. Un intermediaire qui casserait l'extension fait
            // retomber le handshake sur des trames nues, jamais sur une
            // deconnexion.
            .compress,
        ])
    }
}
