import Foundation
import Testing
@testable import MeeshySDK

/// Ce que le Kernel échange ne s'écrit pas dans le cache HTTP de l'app, qui vit sur le disque (#26055).
struct KernelServiceCacheTests {
    private final class Delegate: NSObject, URLSessionDelegate {}

    @Test("la session du Kernel n'a pas de cache, garde le délégué de l'app et laisse son cache intact")
    func uncached() {
        let configuration = URLSessionConfiguration.ephemeral
        let cache = URLCache(memoryCapacity: 1_024, diskCapacity: 0)
        configuration.urlCache = cache
        let delegate = Delegate()
        let app = URLSession(configuration: configuration, delegate: delegate, delegateQueue: nil)
        defer { app.invalidateAndCancel() }

        let kernel = KernelService(api: APIClient(urlSession: app)).network

        #expect(kernel.configuration.urlCache == nil)
        #expect(kernel.delegate === delegate)
        #expect(app.configuration.urlCache === cache)
    }
}
