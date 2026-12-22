package me.meeshy.ui.component.bubble

/**
 * **La pièce servie est-elle celle que cette place montrait depuis l'appareil ?** (#25952) À l'accusé, une pièce envoyée
 * change d'identifiant (`cmid` → id serveur) ET d'adresse (`file:` → https) sans changer de place : rien dans la nouvelle
 * charge ne dit qu'il s'agit de la même. La place, elle, s'en souvient — et seulement pour l'adresse qui a pris la suite.
 */
internal class SentPieceContinuity {
    private var wasOnDevice = false
    private var localUrl: String? = null
    private var servedUrl: String? = null

    /** Vrai quand la pièce de [url] prolonge celle déjà montrée ici : le même fichier local, ou l'adresse qui l'a remplacé. */
    fun follows(isOnDevice: Boolean, url: String?): Boolean {
        if (isOnDevice) {
            val same = wasOnDevice && localUrl == url
            wasOnDevice = true
            localUrl = url
            servedUrl = null
            return same
        }
        if (wasOnDevice) {
            wasOnDevice = false
            servedUrl = url
        }
        return url != null && servedUrl == url
    }
}
