import Testing
import UIKit
import MeeshySDK
@testable import MeeshyUI

/// **L'avatar d'une ligne se décode AVANT que la ligne se monte, hors du fil principal** (#24180).
///
/// Mesuré sur iPhone 18 Pro Max, build Release, démarrage à froid : `CachedAvatarImage.init`
/// lisait le fichier de chaque avatar visible et le décodait sur le fil principal, de 10 à 35 ms
/// dans l'image gelée qui pose la liste. Le préchauffage le décode avant, au palier que l'`init`
/// demandera, pour que l'`init` le trouve en mémoire.
@Suite("AvatarImageWarmup")
struct AvatarImageWarmupTests {

    private final class Calls: @unchecked Sendable {
        private let lock = NSLock()
        private var entries: [(key: String, maxPixelSize: CGFloat, onMain: Bool)] = []

        func record(_ key: String, _ maxPixelSize: CGFloat) {
            let onMain = Thread.isMainThread
            lock.withLock { entries.append((key, maxPixelSize, onMain)) }
        }

        var all: [(key: String, maxPixelSize: CGFloat, onMain: Bool)] { lock.withLock { entries } }
    }

    @Test("chaque avatar est décodé sous la clé et au palier que l'init cherchera")
    func decodes_under_the_key_and_bucket_the_init_looks_up() async {
        let calls = Calls()
        let urls = ["https://cdn.example.com/a.jpg", "https://cdn.example.com/b.jpg"]

        await AvatarImageWarmup.decode(urlStrings: urls, maxPixelSize: 132) { key, size in
            calls.record(key, size)
            return nil
        }

        #expect(Set(calls.all.map(\.key)) == Set(urls.map(AvatarImageWarmup.cacheKey(for:))))
        #expect(calls.all.allSatisfy { $0.maxPixelSize == 132 })
    }

    @Test("aucun décodage ne part sur le fil principal")
    @MainActor
    func never_decodes_on_the_main_thread() async {
        let calls = Calls()

        await AvatarImageWarmup.decode(urlStrings: ["https://cdn.example.com/a.jpg"], maxPixelSize: 132) { key, size in
            calls.record(key, size)
            return nil
        }

        #expect(calls.all.count == 1)
        #expect(calls.all.allSatisfy { !$0.onMain }, "le préchauffage existe pour quitter le fil principal")
    }

    @Test("une adresse vide ou répétée ne se décode pas deux fois")
    func skips_empty_and_repeated_addresses() async {
        let calls = Calls()

        await AvatarImageWarmup.decode(
            urlStrings: ["", "https://cdn.example.com/a.jpg", "https://cdn.example.com/a.jpg"],
            maxPixelSize: 132
        ) { key, size in
            calls.record(key, size)
            return nil
        }

        #expect(calls.all.map(\.key) == [AvatarImageWarmup.cacheKey(for: "https://cdn.example.com/a.jpg")])
    }

    @Test("le palier d'un avatar ne dépend que de sa taille affichée")
    @MainActor
    func the_bucket_is_the_displayed_size_on_this_screen() {
        #expect(AvatarImageWarmup.maxPixelSize(forAvatarOf: 44)
                == DecodeBudget.maxPixelWidth(for: .fitting(CGSize(width: 44, height: 44))))
    }

    /// L'init et le préchauffage lisent la MÊME clé et le MÊME palier : sinon le préchauffage
    /// décoderait une image que l'init ne trouverait pas, et le fil principal paierait deux fois.
    @Test("l'init de CachedAvatarImage cherche sous la clé et au palier du préchauffage")
    func the_init_reads_what_the_warmup_writes() throws {
        let source = try String(contentsOf: URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI/Primitives/CachedAsyncImage.swift"), encoding: .utf8)
        let start = try #require(source.range(of: "public struct CachedAvatarImage: View"))
        let avatar = String(source[start.lowerBound...].prefix(4_000))

        #expect(avatar.components(separatedBy: "AvatarImageWarmup.cacheKey(for:").count - 1 >= 2,
                "l'init et le changement d'adresse cherchent sous la clé du préchauffage")
        #expect(avatar.components(separatedBy: "AvatarImageWarmup.maxPixelSize(forAvatarOf: size)").count - 1 >= 2,
                "l'init et le changement d'adresse décodent au palier du préchauffage")
    }
}
