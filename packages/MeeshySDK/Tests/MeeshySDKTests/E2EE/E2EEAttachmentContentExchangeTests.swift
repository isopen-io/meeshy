import Foundation
import XCTest
@testable import MeeshyE2EE
@testable import MeeshySDK

/// Le pointeur d'une pièce jointe voyage DANS le chiffré libsignal (#10789),
/// entre installations réelles sur la fausse passerelle : la clé, le nom et le
/// type n'atteignent jamais le fil. Ce que devient un
/// contenu d'une version future : `E2EEFutureVersionTests`.
final class E2EEAttachmentContentExchangeTests: XCTestCase {
    private let alice = String(repeating: "a1", count: 12)
    private let bob = String(repeating: "b2", count: 12)
    private let conversation = "conv1"

    private func relay(_ sealed: E2EESealedMessage, from sender: E2EETestPeer, on server: FakeE2EEServer, messageId: String) throws {
        try server.relay(sealed, from: sender.userId, conversationId: conversation, participants: [alice, bob], messageId: messageId)
    }

    func test_aPointerTravelsInsideTheCiphertext_andOpensIntact() async throws {
        let server = FakeE2EEServer()
        let aliceIPhone = try await E2EETestPeer.enroll(alice, on: server)
        let bobIPhone = try await E2EETestPeer.enroll(bob, on: server)
        let fileName = "contrat-\(UUID().uuidString).pdf"
        let sealedFile = try E2EEAttachmentCipher.seal(Data("%PDF-1.7 secret".utf8))
        let pointer = E2EEAttachmentPointer(
            id: "6add00000000000000000a01", key: sealedFile.secret.key, digest: sealedFile.secret.digest,
            size: sealedFile.secret.size, contentType: "application/pdf", fileName: fileName, kind: .file
        )
        let content = E2EEContent(
            text: nil, language: nil, replyTo: nil, conversationId: conversation, clientMessageId: "cid_1",
            sentAt: Date(), attachments: [pointer], fallbackText: "Pièce jointe chiffrée"
        )

        try relay(try await aliceIPhone.sealer.seal(content, to: bob), from: aliceIPhone, on: server, messageId: "m1")

        let envelope = try XCTUnwrap(server.pending(userId: bob, deviceId: bobIPhone.device.deviceId).first)
        guard case .opened(let message) = bobIPhone.opener.open(envelope) else { return XCTFail("enveloppe illisible") }
        let opened = try XCTUnwrap(message.content.attachments?.first)
        XCTAssertEqual(opened, pointer)
        XCTAssertEqual(try E2EEAttachmentCipher.open(sealedFile.blob, with: opened.secret), Data("%PDF-1.7 secret".utf8))
        let wire = server.wire.reduce(Data(), +)
        XCTAssertNil(wire.range(of: Data(fileName.utf8)), "le nom de fichier n'atteint pas le fil")
        XCTAssertNil(wire.range(of: Data("application/pdf".utf8)), "le type n'atteint pas le fil")
        XCTAssertNil(wire.range(of: sealedFile.secret.key), "la clé n'atteint pas le fil")
        XCTAssertNil(wire.range(of: Data(sealedFile.secret.key.base64EncodedString().utf8)), "la clé n'atteint pas le fil, même en base64")
    }
}
