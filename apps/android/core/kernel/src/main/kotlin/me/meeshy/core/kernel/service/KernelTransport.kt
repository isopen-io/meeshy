package me.meeshy.core.kernel.service

/**
 * Le transport du Kernel : une requête sur le client AUTHENTIFIÉ du compte (Bearer, rafraîchissement), rendue
 * telle quelle — statut et corps — pour que [KernelService] lise lui-même les refus (le pipeline commun les
 * aplatirait). L'implémentation OkHttp vit dans `:sdk-core` ; les témoins en injectent une doublure.
 */
public fun interface KernelTransport {
    public suspend fun send(request: KernelRequest): KernelResponse
}

/**
 * [path] est relatif à `/api/v1/` (la forme des registres générés `ApiRoutesMe`). Le jeton de session du coffre
 * voyage dans `X-Kernel-Session`, celui d'UN ajout sans code dans `X-Kernel-Deposit` ; aucun ne remplace la session du compte.
 */
public class KernelRequest(
    public val method: String,
    public val path: String,
    public val query: List<Pair<String, String>> = emptyList(),
    public val json: String? = null,
    public val raw: ByteArray? = null,
    public val session: String? = null,
    public val deposit: String? = null,
    /** [KernelService] refait lui-même cette demande après une panne (#26665) : le client ne la rejoue pas en plus. */
    public val replaysItself: Boolean = false,
) {
    override fun toString(): String = "KernelRequest($method $path)"
}

/** [date] : l'en-tête `Date` servi, d'après lequel une échéance se lit en heure de l'appareil (#24587). [retryAfter] : `Retry-After`, brut. */
public class KernelResponse(public val status: Int, public val body: ByteArray, public val date: String? = null, public val retryAfter: String? = null)

/**
 * Les routes que le Kernel appelle, gabarits du manifeste de la passerelle. Un témoin de `:sdk-core` les confronte
 * aux constantes GÉNÉRÉES `ApiRoutesMe` : une route renommée côté passerelle ne passe pas inaperçue.
 */
public enum class KernelRoute(public val template: String) {
    STATUS("me/kernel"),
    SETUP_START("me/kernel/setup/start"),
    SETUP_TRIAL("me/kernel/setup/trial"),
    SETUP_FINISH("me/kernel/setup/finish"),
    UNLOCK_START("me/kernel/unlock/start"),
    UNLOCK_FINISH("me/kernel/unlock/finish"),
    UNLOCK_ABORT("me/kernel/unlock/abort"),
    LOCK("me/kernel/lock"),
    ALERT_POSITION("me/kernel/alert-position"),
    CODE_START("me/kernel/code/start"),
    CODE_TRIAL("me/kernel/code/trial"),
    CODE_FINISH("me/kernel/code/finish"),
    FOLDERS("me/kernel/folders"),
    FOLDERS_RECOVERY("me/kernel/folders/recovery"),
    ITEMS("me/kernel/items"),
    ITEM("me/kernel/items/{id}"),
    ITEM_COMMIT("me/kernel/items/{id}/commit"),
    ITEM_PART("me/kernel/items/{id}/parts/{n}"),
    ITEMS_MOVE("me/kernel/items/move"),
    DEPOSIT_KEYS("me/kernel/deposit-keys"),
    DEPOSIT_SETTING("me/kernel/deposit-setting"),
    DEPOSITS("me/kernel/deposits"),
    DEPOSIT("me/kernel/deposits/{id}"),
    DEPOSIT_COMMIT("me/kernel/deposits/{id}/commit"),
    DEPOSIT_PART("me/kernel/deposits/{id}/parts/{n}"),
    DEPOSITS_UNCONVERTED("me/kernel/deposits/unconverted"),
    DEPOSITS_CONVERT("me/kernel/deposits/convert"),
    DEPOSITS_DISCARD("me/kernel/deposits/discard"),
    ATTEMPTS("me/kernel/attempts"),
    DESTROY("me/kernel/destroy"),
    DESTROY_CONFIRM("me/kernel/destroy/confirm"),
    MEDIA_LIBRARY("me/media-library"),
    ;

    public fun path(vararg params: Pair<String, String>): String =
        params.fold(template) { path, (name, value) -> path.replace("{$name}", java.net.URLEncoder.encode(value, "UTF-8")) }
}
