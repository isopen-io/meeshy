import Foundation
import Combine
import MeeshySDK

/// La réponse de `POST /posts`, lue sans jamais faire échouer la publication.
///
/// Le serveur a déjà ÉCRIT le post quand cette réponse arrive : une forme
/// inattendue ne doit pas relancer la ligne de la file. `post` est donc `nil`
/// quand la charge ne se lit pas comme un `APIPost`, et l'écho du socket reste
/// alors le seul réconciliateur, comme avant #13443.
nonisolated struct PublishedPostReply: Decodable {
    let post: APIPost?

    init(from decoder: Decoder) throws {
        post = try? APIPost(from: decoder)
    }
}

/// **Une publication confirmée rend son id serveur aux cartes optimistes**
/// (#13443).
///
/// La carte optimiste porte l'identifiant client (`cmid_<uuid>`) jusqu'à sa
/// réconciliation, et seul l'écho `post:created` la faisait : un socket coupé
/// ou un écho perdu laissait la carte sous son cmid, et le client finissait
/// par demander `GET /posts/cmid_<uuid>`. La réponse REST porte le même post ;
/// elle passe par le MÊME canal que l'écho, que le fil, le profil et le statut
/// consomment déjà par cmid. Le second écho, celui du socket, ne trouve plus de
/// carte cmid et se déduplique par id.
///
/// Seul ce que le serveur annonce sur `post:created` y passe : une story et un
/// statut partent sur `story:created` / `status:created`, et le fil les
/// insérerait sinon comme des posts (`belongsToStoryTray`).
nonisolated enum PublicationConfirmation {

    static func echo(of reply: PublishedPostReply, clientMutationId: String) -> SocketPostCreatedData? {
        guard let post = reply.post, !post.belongsToStoryTray else { return nil }
        return SocketPostCreatedData(post: post, clientMutationId: clientMutationId)
    }

    static func announce(
        _ reply: PublishedPostReply,
        clientMutationId: String,
        on channel: PassthroughSubject<SocketPostCreatedData, Never>
    ) {
        guard let echo = echo(of: reply, clientMutationId: clientMutationId) else { return }
        channel.send(echo)
    }
}
