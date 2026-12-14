import Foundation
import MeeshyCore
import Testing
@testable import MeeshySDK

/// **Un message sticker se lit par sa référence (#23147, lot I2)** : la résolution choisit l'item, la variante du
/// Prisme et les textes des zones ; le chargeur lit l'appareil d'abord, le réseau ensuite, et rend le repli
/// plutôt qu'une image vide.
@Suite("Lecture d'un sticker par sa référence")
struct StickerRefReadingTests {

    // MARK: - Fabriques

    static let french = StickerStoreStub.asset("fr-film", lang: "fr")
    static let english = StickerStoreStub.asset("en-film", lang: "en")
    static let anyLanguage = StickerStoreStub.asset("any-film")
    static let arabicCard = StickerStoreStub.asset("ar-card", format: .webp)
    static let thanks = StickerStoreStub.asset("merci-film")
    static let clock = StickerStoreStub.asset("horloge-film")

    static func variantJSON(_ variant: StickerPackVariant) -> [String: Any] {
        ["lang": variant.lang, "format": variant.format.rawValue, "sha256": variant.sha256, "bytes": variant.bytes]
    }

    /// Un manifeste de quatre items : `salut` en trois variantes (fr, en, *), `carte` à une zone de prénom,
    /// `merci` pour toutes les langues, `horloge` à une zone d'heure en deux volets (#23531).
    static func revision(slug: String = "mee", rev: Int = 1) throws -> StickerPackRevision {
        let zone: [String: Any] = [
            "slot": "prenom", "label": "Prénom", "box": ["x": 64, "y": 352, "width": 384, "height": 96],
            "defaultText": "Toi", "maxLength": 12, "maxLines": 1, "minFontSize": 20, "maxFontSize": 64,
            "color": "#1c1941", "weight": "black", "align": "center",
        ]
        let gauge: [String: Any] = [
            "slot": "prenom", "reading": "pourcentage", "min": 0, "max": 100, "floor": 0, "ceil": 1,
            "pieces": [["kind": "barre", "x": 64, "y": 460, "width": 384, "height": 16, "radius": 8, "floor": 12,
                        "paint": ["color": "#0d9488"], "opacity": 1]],
        ]
        let flaps: [String: Any] = [
            "slot": "heure", "label": "Heure", "box": ["x": 40, "y": 150, "width": 420, "height": 220],
            "defaultText": "12:00", "maxLength": 8, "maxLines": 2, "minFontSize": 14, "maxFontSize": 96,
            "color": "#fffdf3", "weight": "bold", "align": "center", "rotation": -3.9,
            "split": ["by": "parts", "separator": ":", "pieces": [
                ["box": ["x": 40, "y": 160, "width": 180, "height": 200], "maxFontSize": 160],
                ["box": ["x": 280, "y": 150, "width": 180, "height": 200], "maxFontSize": 150],
            ]],
        ]
        let manifest: [String: Any] = [
            "pack": slug, "rev": rev,
            "publisher": ["slug": "meeshy", "name": "Meeshy", "verified": true, "official": true],
            "names": ["fr": ["name": "Mee", "description": "Le colibri"]],
            "items": [
                ["key": "salut", "titles": ["fr": "Salut", "en": "Hello"], "alt": "👋",
                 "meaning": ["keywords": ["fr": ["salut"]]],
                 "variants": [french.variant, english.variant, anyLanguage.variant].map(variantJSON)],
                ["key": "carte", "titles": ["fr": "Carte"], "alt": "💌",
                 "meaning": ["keywords": ["fr": ["carte"]]],
                 "variants": [variantJSON(arabicCard.variant)], "zones": [zone], "gauges": [gauge]],
                ["key": "merci", "titles": ["fr": "Merci"], "alt": "🙏",
                 "meaning": ["keywords": ["fr": ["merci"]]],
                 "variants": [variantJSON(thanks.variant)]],
                ["key": "horloge", "titles": ["fr": "Horloge"], "alt": "🕛",
                 "meaning": ["keywords": ["fr": ["heure"]]],
                 "variants": [variantJSON(clock.variant)], "zones": [flaps]],
            ],
        ]
        let data = try JSONSerialization.data(withJSONObject: manifest, options: [.sortedKeys])
        let reading = StickerPackRevision.read(try JSONDecoder().decode(StickerJSONValue.self, from: data))
        return try #require(reading.revision, "manifeste refusé : \(reading.problems)")
    }

    static func pack(_ key: String, alt: String = "👋", lang: String? = nil, slots: [String: String] = [:],
                     rev: Int = 1) throws -> PackStickerRef {
        try #require(PackStickerRef(pack: "mee", rev: rev, key: key, alt: alt, lang: lang, slots: slots))
    }

    // MARK: - Résolution

    @Test("la variante servie est la première langue du prisme que l'item sert, même au rang 2")
    func variantOfTheSecondRank() throws {
        let resolved = try #require(StickerRefResolution.packItem(try Self.pack("salut"), in: try Self.revision(),
                                                                 prism: ["de", "en", "fr"]))
        #expect(resolved.variant.lang == "en")
        #expect(resolved.title == "Hello")
    }

    @Test("sans langue servie dans le prisme, la langue de l'expéditeur, puis la variante pour toutes")
    func senderLanguageThenAnyLanguage() throws {
        let revision = try Self.revision()
        let sender = try #require(StickerRefResolution.packItem(try Self.pack("salut", lang: "fr"), in: revision, prism: ["de"]))
        #expect(sender.variant.lang == "fr")
        let any = try #require(StickerRefResolution.packItem(try Self.pack("salut"), in: revision, prism: ["de"]))
        #expect(any.variant.lang == "*")
    }

    @Test("un texte arabe se pose dans sa zone, de droite à gauche, par la mise en page partagée")
    func arabicZoneIsRightToLeft() throws {
        let resolved = try #require(StickerRefResolution.packItem(try Self.pack("carte", alt: "💌", slots: ["prenom": "مريم"]),
                                                                 in: try Self.revision(), prism: ["ar"]))
        let text = try #require(resolved.texts.first)
        #expect(text.text == "مريم")
        #expect(text.layout.direction == .rtl)
        #expect(text.layout == StickerTextLayout.layout("مريم", in: text.zone))
    }

    @Test("une zone que l'expéditeur ne remplit pas montre son texte par défaut")
    func defaultTextOfAnUnfilledZone() throws {
        let resolved = try #require(StickerRefResolution.packItem(try Self.pack("carte", alt: "💌"), in: try Self.revision(), prism: ["fr"]))
        #expect(resolved.texts.map(\.text) == ["Toi"])
    }

    @Test("la jauge se pose à la valeur que sa zone écrit (#23532)")
    func gaugeFollowsTheWrittenValue() throws {
        let resolved = try #require(StickerRefResolution.packItem(try Self.pack("carte", alt: "💌", slots: ["prenom": "75 %"]),
                                                                 in: try Self.revision(), prism: ["fr"]))
        let pose = try #require(resolved.gauges.first)
        guard case let .bar(x, _, width, _, _, _, _)? = pose.shapes.first else {
            Issue.record("la barre n'est pas posée : \(pose.shapes)")
            return
        }
        #expect(x == 64)
        #expect(width == 288)
    }

    @Test("une zone à morceaux montre un texte par morceau, chacun dans sa boîte, sur une ligne, à sa taille (#23531)")
    func piecedZoneWritesEachPiece() throws {
        let resolved = try #require(StickerRefResolution.packItem(try Self.pack("horloge", alt: "🕛", slots: ["heure": "09:41"]),
                                                                 in: try Self.revision(), prism: ["fr"]))
        #expect(resolved.texts.map(\.text) == ["09", "41"])
        #expect(resolved.texts.map(\.zone.box) == [StickerTextBox(x: 40, y: 160, width: 180, height: 200),
                                                   StickerTextBox(x: 280, y: 150, width: 180, height: 200)])
        #expect(resolved.texts.map(\.zone.maxFontSize) == [160, 150])
        for text in resolved.texts {
            #expect(text.zone.maxLines == 1)
            #expect(text.zone.rotation == -3.9)
            #expect(text.zone.split == nil)
            #expect(text.layout == StickerTextLayout.layout(text.text, in: text.zone))
        }
    }

    @Test("une valeur que les morceaux ne coupent pas s'écrit entière dans la zone, comme chez un client qui les ignore")
    func uncutValueFillsTheZone() throws {
        let resolved = try #require(StickerRefResolution.packItem(try Self.pack("horloge", alt: "🕛", slots: ["heure": "midi"]),
                                                                 in: try Self.revision(), prism: ["fr"]))
        #expect(resolved.texts.map(\.text) == ["midi"])
        #expect(resolved.texts.first?.zone.box == StickerTextBox(x: 40, y: 150, width: 420, height: 220))
    }

    @Test("un texte qui ne dit aucune valeur ne pose aucune jauge")
    func gaugeWithoutValueIsNotPosed() throws {
        let resolved = try #require(StickerRefResolution.packItem(try Self.pack("carte", alt: "💌"), in: try Self.revision(), prism: ["fr"]))
        #expect(resolved.gauges.isEmpty)
    }

    @Test("une référence qui ne se lit pas contre son manifeste ne se résout pas : autre version, clé absente, zone inconnue")
    func unreadableReferenceDoesNotResolve() throws {
        let revision = try Self.revision()
        #expect(StickerRefResolution.packItem(try Self.pack("salut", rev: 2), in: revision, prism: ["fr"]) == nil)
        #expect(StickerRefResolution.packItem(try Self.pack("absent"), in: revision, prism: ["fr"]) == nil)
        #expect(StickerRefResolution.packItem(try Self.pack("carte", slots: ["ville": "Dakar"]), in: revision, prism: ["fr"]) == nil)
    }

    // MARK: - Chargeur

    @Test("un pack déjà sur l'appareil se peint sans réseau")
    func storedPackPaintsWithoutNetwork() async throws {
        let assets = MockStickerAssetStore()
        assets.stubStored(Self.english.data, for: Self.english.variant.sha256)
        let loader = StickerRefLoader(revisions: StubRevisions(revision: try Self.revision(), stored: true), assets: assets,
                                      userStickers: StubUserStickers())
        let artwork = await loader.storedArtwork(for: .pack(try Self.pack("salut")), prism: ["en"])
        guard case .pack(let pack)? = artwork else { Issue.record("attendu un pack, reçu \(String(describing: artwork))"); return }
        #expect(pack.data == Self.english.data)
        #expect(pack.format == .lottie)
        #expect(assets.dataCallCount == 0)
    }

    @Test("un pack absent de l'appareil se télécharge ; un manifeste injoignable rend le repli, jamais une image vide")
    func missingPackDownloadsOrFallsBack() async throws {
        let assets = MockStickerAssetStore()
        assets.stubData(.success(Self.anyLanguage.data), for: Self.anyLanguage.variant.sha256)
        let ref = StickerReference.pack(try Self.pack("salut"))
        let loader = StickerRefLoader(revisions: StubRevisions(revision: try Self.revision()), assets: assets,
                                      userStickers: StubUserStickers())
        #expect(await loader.storedArtwork(for: ref, prism: ["de"]) == nil)
        guard case .pack(let pack) = await loader.artwork(for: ref, prism: ["de"]) else { Issue.record("attendu un pack"); return }
        #expect(pack.data == Self.anyLanguage.data)

        let offline = StickerRefLoader(revisions: StubRevisions(revision: nil), assets: assets, userStickers: StubUserStickers())
        #expect(await offline.artwork(for: ref, prism: ["de"]) == .unavailable(StickerRefFallback(alt: "👋", title: nil)))
    }

    @Test("un sticker de bibliothèque se lit par son identifiant ; refusé, il rend son texte alternatif")
    func userStickerReadsOrFallsBack() async throws {
        let ref = StickerReference.user(try #require(UserStickerRef(id: String(repeating: "a", count: 32), alt: "🐱")))
        let served = StickerRefLoader(revisions: StubRevisions(revision: nil), assets: MockStickerAssetStore(),
                                      userStickers: StubUserStickers(data: Data([1, 2, 3])))
        #expect(await served.artwork(for: ref, prism: ["fr"]) == .image(Data([1, 2, 3])))
        let refused = StickerRefLoader(revisions: StubRevisions(revision: nil), assets: MockStickerAssetStore(),
                                       userStickers: StubUserStickers())
        #expect(await refused.artwork(for: ref, prism: ["fr"]) == .unavailable(StickerRefFallback(alt: "🐱", title: nil)))
    }

    @Test("un emoji se dessine par son glyphe, sans rien lire")
    func emojiNeedsNothing() async throws {
        let loader = StickerRefLoader(revisions: StubRevisions(revision: nil), assets: MockStickerAssetStore(),
                                      userStickers: StubUserStickers())
        let emoji = StickerReference.emoji(try #require(EmojiStickerRef(glyph: "🎉")))
        #expect(await loader.storedArtwork(for: emoji, prism: []) == .glyph("🎉"))
    }

    // MARK: - Adresse signée

    @Test("l'adresse signée se pose sur le serveur qui l'a signée ; une adresse vers un autre hôte est refusée")
    func signedAddressStaysOnItsServer() {
        let origin = "https://gate.meeshy.me"
        #expect(UserStickerStore.address("/api/v1/stickers/file/t", origin: origin)?.absoluteString
                == "https://gate.meeshy.me/api/v1/stickers/file/t")
        #expect(UserStickerStore.address("https://gate.meeshy.me/api/v1/stickers/file/t", origin: origin) != nil)
        #expect(UserStickerStore.address("https://evil.example/api/v1/stickers/file/t", origin: origin) == nil)
        #expect(UserStickerStore.address("//evil.example/x", origin: origin) == nil)
    }

    @Test("deux lectures du même sticker de bibliothèque ne demandent qu'une adresse, puis servent la mémoire")
    func userStickerIsGrantedOnce() async throws {
        let host = StickerStoreStub.host()
        let url = "https://\(host)/api/v1/stickers/file/jeton"
        StickerStoreStubProtocol.enqueue([.ok(Data([9, 9]))], for: url)
        let grants = Locked(uncheckedState: 0)
        let store = UserStickerStore(
            grant: { id in
                grants.mutateUnchecked { $0 += 1 }
                return UserStickerGrant(id: id, url: "/api/v1/stickers/file/jeton", mimeType: "image/webp",
                                        width: 512, height: 512, animated: false)
            },
            transport: StickerStoreStub.transport(), serverOrigin: { "https://\(host)" }, reader: { "lecteur-a" })
        let id = String(repeating: "b", count: 32)
        #expect(try await store.data(for: id) == Data([9, 9]))
        #expect(try await store.data(for: id) == Data([9, 9]))
        #expect(await store.storedData(for: id) == Data([9, 9]))
        #expect(grants.mutateUnchecked { $0 } == 1)
    }

    // MARK: - Un lecteur, pas un processus

    /// Un magasin dont la passerelle sert le sticker au lecteur A et le refuse (404) à tout autre.
    private func accountScopedStore(host: String, reader: Locked<String?>, now: Locked<Date>) -> UserStickerStore {
        StickerStoreStubProtocol.enqueue([.ok(Data([7])), .ok(Data([7])), .ok(Data([7]))], for: "https://\(host)/api/v1/stickers/file/a")
        return UserStickerStore(
            grant: { id in
                guard reader.mutateUnchecked({ $0 }) == "lecteur-a" else { throw UserStickerReadingError.status(404) }
                return UserStickerGrant(id: id, url: "/api/v1/stickers/file/a", mimeType: "image/webp", width: 512, height: 512, animated: false)
            },
            transport: StickerStoreStub.transport(), serverOrigin: { "https://\(host)" },
            reader: { reader.mutateUnchecked { $0 } }, clock: { now.mutateUnchecked { $0 } })
    }

    @Test("ce que le compte A a lu ne se peint pas pour le compte B, qui redemande et se voit refuser")
    func anotherAccountSeesNothingOfTheFirst() async throws {
        let reader = Locked<String?>(uncheckedState: "lecteur-a")
        let store = accountScopedStore(host: StickerStoreStub.host(), reader: reader, now: Locked(uncheckedState: Date()))
        let id = String(repeating: "c", count: 32)
        #expect(try await store.data(for: id) == Data([7]))
        reader.mutateUnchecked { $0 = "lecteur-b" }
        #expect(await store.storedData(for: id) == nil)
        await #expect(throws: UserStickerReadingError.self) { try await store.data(for: id) }
    }

    @Test("sans session, rien ne se garde ni ne se lit")
    func noSessionReadsNothing() async throws {
        let store = accountScopedStore(host: StickerStoreStub.host(), reader: Locked(uncheckedState: nil), now: Locked(uncheckedState: Date()))
        await #expect(throws: UserStickerReadingError.self) { try await store.data(for: String(repeating: "d", count: 32)) }
    }

    @Test("les octets ne survivent pas à l'adresse qui les a servis, ni à la purge de la session")
    func keptBytesExpireAndPurge() async throws {
        let now = Locked(uncheckedState: Date())
        let store = accountScopedStore(host: StickerStoreStub.host(), reader: Locked(uncheckedState: "lecteur-a"), now: now)
        let id = String(repeating: "e", count: 32)
        _ = try await store.data(for: id)
        now.mutateUnchecked { $0 = $0.addingTimeInterval(UserStickerStore.grantLifetime + 1) }
        #expect(await store.storedData(for: id) == nil)
        _ = try await store.data(for: id)
        await store.purge()
        #expect(await store.storedData(for: id) == nil)
    }

    @Test("un refus se retient : la liste qui défile ne redemande pas l'adresse")
    func refusalIsRemembered() async throws {
        let grants = Locked(uncheckedState: 0)
        let store = UserStickerStore(
            grant: { _ in
                grants.mutateUnchecked { $0 += 1 }
                throw UserStickerReadingError.status(404)
            },
            transport: StickerStoreStub.transport(), serverOrigin: { "https://gate.test" }, reader: { "lecteur-a" })
        let id = String(repeating: "f", count: 32)
        await #expect(throws: UserStickerReadingError.self) { try await store.data(for: id) }
        await #expect(throws: UserStickerReadingError.self) { try await store.data(for: id) }
        #expect(grants.mutateUnchecked { $0 } == 1)
    }

    @Test("une coupure ne se retient pas comme un refus")
    func outageIsNotARefusal() {
        #expect(UserStickerStore.isRefusal(UserStickerReadingError.status(404)))
        #expect(UserStickerStore.isRefusal(UserStickerReadingError.foreignAddress))
        #expect(!UserStickerStore.isRefusal(UserStickerReadingError.status(503)))
        #expect(!UserStickerStore.isRefusal(URLError(.notConnectedToInternet)))
        #expect(!UserStickerStore.isRefusal(CancellationError()))
    }

    @Test("l'adresse signée refuse un hôte déguisé : identifiants, autre schéma, barre inverse")
    func signedAddressRefusesDisguisedHosts() {
        let origin = "https://gate.meeshy.me"
        #expect(UserStickerStore.address("https://gate.meeshy.me@evil.example/x", origin: origin) == nil)
        #expect(UserStickerStore.address("https://x@gate.meeshy.me/x", origin: origin) == nil)
        #expect(UserStickerStore.address("http://gate.meeshy.me/x", origin: origin) == nil)
        #expect(UserStickerStore.address("/\\evil.example/x", origin: origin) == nil)
        #expect(UserStickerStore.address("api/v1/stickers/file/t", origin: origin) == nil)
    }
}

// MARK: - Doublures

struct StubRevisions: StickerPackRevisionStoreProviding {
    let revision: StickerPackRevision?
    /// Le manifeste est-il déjà sur l'appareil ?
    var stored = false

    func revision(_ key: StickerPackRevisionKey) async throws -> StickerPackRevision {
        guard let revision, revision.pack == key.slug, revision.rev == key.rev else { throw StickerStoreError.unreachable }
        return revision
    }

    func storedRevision(_ key: StickerPackRevisionKey) async -> StickerPackRevision? {
        guard stored, let revision, revision.pack == key.slug, revision.rev == key.rev else { return nil }
        return revision
    }

    func hasRevision(_ key: StickerPackRevisionKey) async -> Bool {
        await storedRevision(key) != nil
    }
}

struct StubUserStickers: UserStickerReading {
    var data: Data?

    func storedData(for id: String) async -> Data? {
        nil
    }

    func data(for id: String) async throws -> Data {
        guard let data else { throw UserStickerReadingError.status(404) }
        return data
    }
}
