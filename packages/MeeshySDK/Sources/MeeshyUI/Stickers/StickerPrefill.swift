import Foundation
import MeeshySDK

/// **Le cache pré-rempli que MeeshyUI embarque (#23147)** : Mee, Meo et Mee & Meo, à la version courante du
/// registre (`scripts/build-ios-sticker-prefill.mjs`). Les magasins du SDK le trouvent seuls dans le paquet de
/// l'application (`StickerPrefilledCache.bundled()`) ; cette porte le lit dans le paquet de MeeshyUI même, pour
/// le prouver sans application.
public enum StickerPrefill {
    public static var cache: StickerPrefilledCache? {
        StickerPrefilledCache.bundled(in: .module)
    }
}
