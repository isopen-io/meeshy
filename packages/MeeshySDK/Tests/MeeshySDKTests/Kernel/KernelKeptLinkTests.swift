import CryptoKit
import Foundation
import Testing
@testable import MeeshySDK

/// Un signet (#26059) : un lien et une date, jamais une copie.
struct KernelKeptLinkTests {
    private struct Vectors: Decodable {
        struct Read: Decodable { let label: String; let json: String; let partCount: Int; let expected: String; let kind: String?; let body: StickerJSONValue? }
        let read: [Read]
    }

    private struct Cards: Decodable {
        struct Served: Decodable { let label: String; let expiresAt: String?; let isMine: Bool; let referenceAccess: ReferenceAccess?; let expected: String }
        struct Refused: Decodable { let label: String; let status: Int?; let code: String?; let reason: String?; let expected: String }
        let now: String
        let served: [Served]
        let refused: [Refused]
    }

    /// Ce qu'un client a scellé : `packages/shared/fixtures/kernel-kept-sealed/<client>-links.json`.
    private struct Sealed: Codable {
        struct Item: Codable {
            let clientItemId: String; let wrappedDek: String; let encryptedManifest: String; let partCount: Int; let part: String
            let kind: String; let id: String; let type: String?; let keptAt: String
        }
        let masterKeyHex: String
        let wrappedFolderKey: String
        let links: [Item]
    }

    private static let post = KernelKeptLink(.post(id: "64f0c0ffee0000000000b001", type: "STORY"), keptAt: "2026-12-23T10:00:00.000Z")
    private static let community = KernelKeptLink(.community(id: "64f0c0ffee0000000000c001"), keptAt: "2026-12-23T10:00:00.001Z")

    private static func fixture(_ name: String) throws -> Data {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<5 { url.deleteLastPathComponent() }
        return try Data(contentsOf: url.appendingPathComponent("shared/fixtures/\(name).json"))
    }

    private static func draft(_ link: KernelKeptLink) throws -> KernelKeptDraft {
        guard case .ready(let draft) = KernelKeptDraft.compose(link, account: "me") else { throw KernelCrypto.Failure.malformed }
        return draft
    }

    private static func instant(_ text: String) throws -> Date {
        try Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(text)
    }

    @Test("chaque lecture partagée rend la même issue, et le lien seul")
    func readings() throws {
        let vectors = try JSONDecoder().decode(Vectors.self, from: Self.fixture("kernel-kept-links.vectors"))
        #expect(vectors.read.count >= 15)
        for vector in vectors.read {
            switch KernelKept.read(Data(vector.json.utf8), partCount: vector.partCount) {
            case .newer: #expect(vector.expected == "newer", "\(vector.label)")
            case .unreadable: #expect(vector.expected == "unreadable", "\(vector.label)")
            case .message: Issue.record("un message : \(vector.label)")
            case .link(let link):
                #expect(vector.expected == "ok", "\(vector.label)")
                #expect(link.kind == vector.kind, "\(vector.label)")
                #expect(try JSONDecoder().decode(StickerJSONValue.self, from: JSONEncoder().encode(link)) == vector.body, "\(vector.label)")
            }
        }
    }

    @Test("un signet pèse, scellé, autant que le plus petit message")
    func sameSize() throws {
        let message = try #require(KeptSample.draft().body)
        for link in [Self.post, Self.community] {
            let body = try #require(Self.draft(link).body)
            #expect(body.manifestJSON.count == message.manifestJSON.count)
            #expect(body.content.size == message.content.size)
            #expect(try body.content.read(offset: 0, length: body.content.size) == Data(count: body.content.size))
            #expect(KernelKept.read(body.manifestJSON, partCount: 1) == .link(link))
        }
    }

    @Test("un lien qui ne se relirait pas se refuse")
    func invalid() {
        for link in [KernelKeptLink(.post(id: "", type: "POST"), keptAt: Self.post.keptAt), KernelKeptLink(.post(id: "a", type: ""), keptAt: Self.post.keptAt),
                     KernelKeptLink(.community(id: ""), keptAt: Self.post.keptAt), KernelKeptLink(.community(id: "a"), keptAt: "2026-12-23")] {
            guard case .invalid = KernelKeptDraft.compose(link, account: "me") else { Issue.record("accepté"); continue }
        }
        guard case .invalid = KernelKeptDraft.compose(Self.post, account: " ") else { Issue.record("sans compte"); return }
    }

    @Test("la carte dit la même chose partout, et une panne n'est jamais une suppression")
    func cards() throws {
        let cards = try JSONDecoder().decode(Cards.self, from: Self.fixture("kernel-kept-cards.vectors"))
        let now = try Self.instant(cards.now)
        #expect(cards.served.count >= 9 && cards.refused.count >= 15)
        for row in cards.served {
            let card = KernelKeptCard.served(expiresAt: row.expiresAt, isMine: row.isMine, referenceAccess: row.referenceAccess, now: now)
            #expect(card.rawValue == row.expected, "\(row.label)")
        }
        for row in cards.refused { #expect(KernelKeptCard.refused(status: row.status, code: row.code, reason: row.reason).rawValue == row.expected, "\(row.label)") }
    }

    @Test("une échéance illisible est une panne, jamais une publication sans échéance", arguments: ["demain", "", "2026-12-22", "1766397600"])
    func unreadableExpiry(expiresAt: String) throws {
        let now = try Self.instant("2026-12-23T10:00:00.000Z")
        for access in [nil, ReferenceAccess.granted] {
            #expect(KernelKeptCard.served(expiresAt: expiresAt, isMine: false, referenceAccess: access, now: now) == .unreachable)
        }
    }

    @Test("« Réessayer » s'offre dès que la réponse a pu cacher une panne ou une session perdue")
    func retry() {
        #expect(KernelKeptCard.allCases.filter(\.offersRetry) == [.unavailable, .unreachable])
    }

    @Test("rien du lien ne sort par une description ni par un miroir")
    func silent() throws {
        let link = KernelKeptLink(.post(id: "SECRET", type: "SECRET"), keptAt: Self.post.keptAt)
        for value in [link, link.target, KernelKeptReading.link(link), KernelKeptOpening.link(link), KernelKeptEntry.Summary.link(link)] as [Any] {
            var dumped = ""
            dump(value, to: &dumped)
            for text in [dumped, String(describing: value), String(reflecting: value)] { #expect(!text.contains("SECRET")) }
        }
    }

    private static func hex(_ data: Data) -> String { data.map { String(format: "%02x", $0) }.joined() }

    private static func bytes(_ hex: String) -> Data {
        let digits = Array(hex)
        return Data(stride(from: 0, to: digits.count, by: 2).map { UInt8(String(digits[$0...$0 + 1]), radix: 16) ?? 0 })
    }

    private static func seal() throws -> Sealed {
        let masterKey = KernelCrypto.randomKey(), folderKey = KernelCrypto.randomKey()
        let links = try [post, community].map { link -> Sealed.Item in
            let draft = try draft(link)
            let body = try #require(draft.body)
            let (id, type): (String, String?) = switch link.target {
            case .post(let id, let type): (id, type)
            case .community(let id): (id, nil)
            }
            return Sealed.Item(
                clientItemId: draft.clientItemId,
                wrappedDek: try KernelCrypto.wrapItemKey(body.itemKey, categoryKey: folderKey, clientItemId: draft.clientItemId),
                encryptedManifest: try KernelCrypto.sealManifestJSON(body.manifestJSON, dek: body.itemKey), partCount: 1,
                part: try KernelCrypto.sealPart(from: body.content, part: 0, dek: body.itemKey).base64URLEncodedKernel(),
                kind: link.kind, id: id, type: type, keptAt: link.keptAt
            )
        }
        return Sealed(masterKeyHex: hex(masterKey.withUnsafeBytes { Data($0) }),
                      wrappedFolderKey: try KernelCrypto.wrapCategoryKey(folderKey, with: masterKey, category: KernelKept.folder), links: links)
    }

    @Test("un signet scellé par chaque client s'ouvre ici")
    func opensEveryClient() throws {
        if let out = ProcessInfo.processInfo.environment["KERNEL_KEPT_SEALED_OUT"] {
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
            try encoder.encode(Self.seal()).write(to: URL(fileURLWithPath: out).appendingPathComponent("swift-links.json"))
        }
        for client in ["swift", "kotlin"] {
            let sealed = try JSONDecoder().decode(Sealed.self, from: Self.fixture("kernel-kept-sealed/\(client)-links"))
            let folderKey = try KernelCrypto.unwrapCategoryKey(sealed.wrappedFolderKey, with: SymmetricKey(data: Self.bytes(sealed.masterKeyHex)), category: KernelKept.folder)
            #expect(sealed.links.map(\.kind) == ["post", "community"])
            for item in sealed.links {
                let dek = try KernelCrypto.unwrapItemKey(item.wrappedDek, categoryKey: folderKey, clientItemId: item.clientItemId)
                let manifest = try KernelCrypto.openManifestJSON(item.encryptedManifest, dek: dek)
                #expect(manifest.count == 8_192, "\(client)")
                let target: KernelKeptLink.Target = item.type.map { .post(id: item.id, type: $0) } ?? .community(id: item.id)
                #expect(KernelKept.read(manifest, partCount: item.partCount) == .link(KernelKeptLink(target, keptAt: item.keptAt)), "\(client)")
                let part = try #require(Data(base64URLKernel: item.part))
                #expect(try KernelCrypto.openPart(part, part: 0, partCount: 1, dek: dek) == Data(count: 4_096), "\(client)")
            }
        }
    }
}
