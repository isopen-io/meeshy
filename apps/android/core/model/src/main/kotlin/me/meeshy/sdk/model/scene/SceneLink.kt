package me.meeshy.sdk.model.scene

import me.meeshy.sdk.model.StorySticker
import me.meeshy.sdk.model.deeplink.DeepLinkUrl
import me.meeshy.sdk.model.sticker.StickerSlotFiller
import me.meeshy.sdk.model.sticker.StickerTemplateCatalog
import me.meeshy.sdk.model.sticker.StickerTemplateFamily

/** Un lien reconnu : l'adresse à ouvrir, et l'hôte à lire (minuscules, sans `www.`). */
data class SceneTypedLink(val url: String, val host: String)

/**
 * **Un lien posé sur une scène (#25072)** : un sticker de la famille lien, son adresse dans l'emplacement [URL_SLOT]. Aucun
 * genre d'objet nouveau — un lecteur d'avant y voit un sticker et son repli 🔗.
 *
 * Fail-closed : seules `https` et `http` s'ouvrent, sans identifiants dans l'adresse (`https://banque.fr@pirate.io`), sans
 * blanc ni caractère de contrôle, [MAX_LENGTH] caractères au plus. Miroir de `packages/shared/utils/scene-link.ts` et de
 * `SceneLink.swift` : la passerelle l'applique à l'écriture, le lecteur la rejoue avant d'ouvrir.
 */
object SceneLink {

    const val URL_SLOT: String = StickerSlotFiller.LINK_URL
    const val TITLE_SLOT: String = StickerSlotFiller.LINK_TITLE
    const val HOST_SLOT: String = StickerSlotFiller.LINK_HOST
    const val MAX_LENGTH: Int = 2048

    private const val WWW = "www."
    private const val BYTE_ORDER_MARK = '\uFEFF'
    private const val FORBIDDEN_IN_HOST = "%<>\\^|@"
    private const val MAX_PORT_DIGITS = 5
    private const val MIN_TLD = 2
    private const val MIN_WWW_LABELS = 3
    private val webSchemes = setOf("https", "http")

    /**
     * Les extensions qu'un domaine tapé SANS schéma ni `www.` doit porter (`SCENE_LINK_BARE_TLDS`) : « photo.jpg » ou
     * « readme.md » ont la forme d'un domaine, et un texte se laisse tel quel plutôt que de devenir un lien à tort.
     */
    val BARE_TLDS: Set<String> = (
        "com net org edu gov int io me ai app dev co tv fm gg xyz info biz shop store blog site online tech cloud live " +
            "news world life studio design art music video photo page link click space fun club social network media agency " +
            "africa paris eu fr be ch lu mc ca us uk ie de at es pt it nl dk se no fi is pl cz sk hu ro bg gr tr ru ua " +
            "cm ci sn ma dz tn ng gh ke za cd cg ga bj tg ml bf ne rw eg sa ae il in cn jp kr id th vn my sg hk tw ph " +
            "au nz mx br ar cl pe uy ve ec cu do ht re gp mq gf nc pf mu mg"
        ).split(' ').toSet()

    fun isSafe(raw: String?): Boolean = parsed(raw) != null

    /** [raw] elle-même si elle n'ouvre que le web, `null` sinon : jamais une adresse réécrite. */
    fun safe(raw: String?): String? = raw?.takeIf(::isSafe)

    /** L'adresse qu'ouvre un sticker de la famille lien, relue par [safe] ; `null` : il n'ouvre rien. */
    fun of(sticker: StorySticker): String? = of(sticker.templateId, sticker.slots)

    fun of(templateId: String, slots: Map<String, String>): String? =
        if (isLinkTemplate(templateId)) urlOf(slots) else null

    fun urlOf(slots: Map<String, String>): String? = safe(slots[URL_SLOT])

    fun isLinkTemplate(templateId: String): Boolean =
        StickerTemplateCatalog.template(templateId)?.family == StickerTemplateFamily.LINK

    /** L'hôte tel qu'on le lit : en minuscules, sans `www.` ; vide pour une adresse refusée. */
    fun displayHost(url: String): String = hostOf(url).removePrefix(WWW)

    /** L'hôte de l'adresse elle-même, `www.` compris ; vide pour une adresse refusée. */
    internal fun hostOf(url: String): String = parsed(url)?.host.orEmpty()

    /** Les emplacements d'un lien posé : trois VALEURS, dont le titre seulement s'il y en a un ; `null` : adresse refusée. */
    fun slots(url: String, title: String? = null): Map<String, String>? {
        if (!isSafe(url)) return null
        val heading = title?.trim().orEmpty()
        return buildMap {
            put(URL_SLOT, url)
            put(HOST_SLOT, displayHost(url))
            if (heading.isNotEmpty()) put(TITLE_SLOT, heading)
        }
    }

    /**
     * Ce que l'auteur tape dans le champ « Lien » : là, il a DIT qu'il écrivait une adresse. Sans schéma, elle se lit en
     * https ; un AUTRE schéma (`javascript:`) n'est jamais réécrit, il est refusé. Miroir de `SceneLink.typed` (Swift).
     */
    fun typed(text: String): SceneTypedLink? {
        val trimmed = text.trim()
        if (trimmed.isEmpty()) return null
        return linkOf(if (declaresScheme(trimmed)) trimmed else "https://$trimmed")
    }

    /**
     * Le texte ENTIER est-il un lien (`sceneLinkFromText`) ? `null` sinon : une phrase qui en contient un reste une phrase,
     * on ne remplace jamais ce que l'auteur a écrit autour.
     */
    fun fromText(text: String): SceneTypedLink? {
        val typed = text.trim()
        if (typed.isEmpty() || typed.length > MAX_LENGTH || typed.any { it.isWhitespace() }) return null
        return when {
            typed.startsWith("https://", ignoreCase = true) || typed.startsWith("http://", ignoreCase = true) -> linkOf(typed)
            isBareAddress(typed) -> linkOf("https://$typed")
            else -> null
        }
    }

    private fun linkOf(url: String): SceneTypedLink? = safe(url)?.let { SceneTypedLink(it, displayHost(it)) }

    private fun parsed(raw: String?): DeepLinkUrl? {
        if (raw.isNullOrEmpty() || raw.length > MAX_LENGTH || BYTE_ORDER_MARK in raw) return null
        val url = DeepLinkUrl.parse(raw) ?: return null
        return url.takeIf { it.scheme in webSchemes && it.userInfo == null && isHost(it.host) }
    }

    private fun isHost(host: String): Boolean =
        host.isNotEmpty() && host.none { it in FORBIDDEN_IN_HOST } &&
            (host.none { it == '[' || it == ']' } || (host.startsWith("[") && host.endsWith("]")))

    /** `lettre(lettre|chiffre|+|.|-)*:` non suivi d'un port : « meeshy.me:8080 » est un hôte, « javascript:x » un schéma. */
    private fun declaresScheme(text: String): Boolean {
        val colon = text.indexOf(':')
        if (colon <= 0 || !isLetter(text[0])) return false
        if (!text.substring(0, colon).all { isLetter(it) || isDigit(it) || it in "+.-" }) return false
        return text.getOrNull(colon + 1)?.let { !isDigit(it) } ?: true
    }

    /** Un domaine sans schéma : des étiquettes, une extension de la liste (ou `www.` devant), un port et un chemin facultatifs. */
    private fun isBareAddress(typed: String): Boolean {
        val authority = typed.takeWhile { it != '/' && it != '?' && it != '#' }.split(':')
        if (authority.size > 2 || authority.drop(1).any { !isPort(it) }) return false
        val labels = authority[0].split('.')
        val tld = labels.last()
        if (labels.size < 2 || !labels.dropLast(1).all(::isLabel)) return false
        if (tld.length < MIN_TLD || !tld.all(::isLetter)) return false
        return (labels.size >= MIN_WWW_LABELS && labels[0].equals("www", ignoreCase = true)) || tld.lowercase() in BARE_TLDS
    }

    private fun isPort(text: String): Boolean = text.length in 1..MAX_PORT_DIGITS && text.all(::isDigit)

    private fun isLabel(text: String): Boolean =
        text.isNotEmpty() && text.first() != '-' && text.last() != '-' && text.all { isLetter(it) || isDigit(it) || it == '-' }

    private fun isLetter(c: Char): Boolean = c in 'a'..'z' || c in 'A'..'Z'

    private fun isDigit(c: Char): Boolean = c in '0'..'9'
}
