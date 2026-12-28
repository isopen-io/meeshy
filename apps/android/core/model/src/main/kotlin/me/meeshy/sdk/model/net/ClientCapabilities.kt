package me.meeshy.sdk.model.net

/** Une capacité NOMMÉE que ce binaire peut déclarer à la passerelle. */
public enum class ClientCapability(public val wire: String) {
    /** L'étape d'onboarding `age` et `viewerWriteRestriction` dans `/me/onboarding`. */
    ONBOARDING_AGE("onboarding-age"),

    /** L'étape d'onboarding `profile` (« Montre-toi », avatar et bannière) dans `/me/onboarding` (#17238). */
    ONBOARDING_PROFILE("onboarding-profile"),

    /** Le lien de connexion lié à l'appareil. */
    LINK_DEVICE_BINDING("link-device-binding"),

    /**
     * #19049 — ce binaire tient les compteurs d'accusés des messages par la socket : la fenêtre de messages se revalide sans
     * eux (ETag faible). Aucun cache HTTP ne resservirait ici le corps d'un 200 sur un 304 (le client API n'en installe
     * pas), et une fenêtre se relit en entier après chaque (re)connexion (`LiveReceiptsContinuity`).
     */
    LIVE_RECEIPTS("live-receipts"),

    /**
     * #9638 — ce binaire lit `updatedAt` sur la ligne de `GET /conversations` : il en tire le point de reprise de sa relecture
     * différentielle, et garde ce que le direct a écrit pendant la requête (`ConversationCacheSource`).
     */
    LIST_DELTA("list-delta"),

    /**
     * #23275 — ce binaire complète une personne réduite à `{ id, identityVersion }` depuis son cache de personnes. Jamais
     * dans [ClientCapabilities.declared] : elle ne part que sur une requête marquée [IdentityRefOptIn], celle d'un appelant
     * qui sait compléter la page, et qui la relit sans elle quand une identité ne se résout pas (#23296).
     */
    IDENTITY_REF("identity-ref"),

    /**
     * #26651 — les trois autres surfaces, une capacité CHACUNE (#23294) : l'auteur d'un message, celui d'une publication (et de
     * ce qu'elle republie, et de ses commentaires en aperçu), celui d'un commentaire. Comme [IDENTITY_REF], jamais dans
     * [ClientCapabilities.declared] : elles ne partent que sur une lecture étiquetée [SurfaceIdentityRefOptIn], dont
     * l'appelant complète chaque personne avant de rendre la page.
     */
    IDENTITY_REF_MESSAGES("identity-ref-messages"),
    IDENTITY_REF_FEED("identity-ref-feed"),
    IDENTITY_REF_COMMENTS("identity-ref-comments"),
}

/** Le marqueur (étiquette OkHttp / `@Tag` Retrofit) d'une requête dont l'appelant résout les personnes réduites. */
public object IdentityRefOptIn

/** Le même marqueur pour une page de messages, du fil ou de commentaires : il dit QUELLE surface l'appelant complète. */
public data class SurfaceIdentityRefOptIn(public val capability: ClientCapability)

/**
 * Ce que ce binaire sait LIRE, déclaré à chaque requête (`X-Meeshy-Capabilities`) —
 * miroir de `ClientCapabilities` (iOS).
 *
 * La production a des utilisateurs : une passerelle plus récente ne sert une forme
 * nouvelle qu'au client qui la DÉCLARE. Déclarer avant de savoir lire échangerait une
 * dégradation lisible contre un écran vide. [declared] ne liste donc que ce dont l'écran
 * est livré : `ONBOARDING_AGE` et `LINK_DEVICE_BINDING` y entrent le jour où leurs écrans
 * existent, jamais avant. `ONBOARDING_PROFILE` y est : la carte « Montre-toi » est livrée (#17238). `LIVE_RECEIPTS` y est :
 * les accusés voyagent par la socket et la fenêtre se relit en entier après une coupure (#19049). `LIST_DELTA` y est : la liste
 * se relit par ce qui a changé (#9638).
 */
public object ClientCapabilities {
    public const val HEADER_NAME: String = "X-Meeshy-Capabilities"

    public val declared: List<ClientCapability> = listOf(
        ClientCapability.ONBOARDING_PROFILE,
        ClientCapability.LIVE_RECEIPTS,
        ClientCapability.LIST_DELTA,
    )

    /** La valeur de l'en-tête, ou `null` quand rien n'est déclaré (l'en-tête est alors omis). */
    public fun headerValue(capabilities: List<ClientCapability> = declared): String? =
        capabilities.takeIf { it.isNotEmpty() }?.joinToString(",") { it.wire }
}
