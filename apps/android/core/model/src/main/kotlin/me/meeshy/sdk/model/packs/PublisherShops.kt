package me.meeshy.sdk.model.packs

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import me.meeshy.sdk.model.appearance.LossyListSerializer
import me.meeshy.sdk.model.pack.PackDomain

/**
 * L'éditeur d'un pack (#16274) — miroir de `PackPublisherRef` (`packages/shared/types/pack-publisher.ts`, iOS
 * `PackPublisherModels.swift`) : son adresse et son nom de boutique, jamais le compte qui le possède.
 */
@Serializable
data class PackPublisherRef(
    val slug: String,
    val name: String,
    val verified: Boolean = false,
    /** L'éditeur du compte officiel Meeshy. */
    val official: Boolean = false,
)

/**
 * Les trois boutiques d'un créateur (#24020), dans l'ordre de `PUBLISHER_SHOPS`
 * (`packages/shared/types/publisher-shops.ts`). On ne les ouvre QUE depuis la fiche du créateur.
 */
enum class PublisherShop(val wire: String) {
    STICKERS("stickers"),

    /** Les décorations de bannière (bannières, cadres de bannière) et d'avatar (contours). */
    DECORATIONS("decorations"),

    /** Les décorations d'achievement : les cadres de gloire que le jeu Meeshy récompense. */
    ACHIEVEMENTS("achievements"),
    ;

    companion object {
        /** Une boutique que ce client ne connaît pas se lit `null` : elle est retirée, jamais une erreur. */
        fun fromWire(raw: String?): PublisherShop? = entries.firstOrNull { it.wire == raw?.trim()?.lowercase() }

        /** La boutique où se range un pack de ce domaine ; `null` pour un domaine qui n'en a pas (`publisherShopOf`). */
        fun of(domain: PackDomain): PublisherShop? = when (domain) {
            PackDomain.STICKER -> STICKERS
            PackDomain.BANNER, PackDomain.BANNER_FRAME, PackDomain.AVATAR_RING -> DECORATIONS
            PackDomain.GLORY_FRAME -> ACHIEVEMENTS
            PackDomain.WALLPAPER, PackDomain.UNKNOWN -> null
        }
    }
}

/** De 3 à 7 exemples par pack ; moins seulement si le pack en a moins — aucun exemple ne s'invente. */
object PublisherShopExampleLimits {
    const val MIN: Int = 3
    const val MAX: Int = 7
}

/**
 * Un exemple d'un pack : la clé de l'item et, quand l'item a sa propre image, son adresse servie
 * (`/api/v1/pack-assets/<sha16>.<ext>`) — une image fixe, ou un film `.lottie` (Mee, Meo, Mee & Meo). `image` nul :
 * l'exemple se dessine par sa clé depuis le contrat du pack (bannières, contours d'avatar).
 */
@Serializable
data class PublisherShopExample(val key: String, val image: String? = null) {
    /** Le chemin servi, blanc ou absent = aucun. */
    val imagePath: String? get() = image?.trim()?.takeIf { it.isNotEmpty() }

    /** Un film Lottie (`.lottie`, servi `application/zip`), à jouer coupé à son cadre. */
    val isFilm: Boolean get() = imagePath?.substringBefore('?')?.lowercase()?.endsWith(".lottie") == true
}

object PublisherShopExampleListSerializer : LossyListSerializer<PublisherShopExample>(
    PublisherShopExample.serializer(),
    maxKept = PublisherShopExampleLimits.MAX,
)

/**
 * Un pack d'une boutique de créateur : le résumé que sert déjà la vitrine unique (`installed`, `removable`, `names`,
 * prix, possession…) plus ses exemples. Tout est additif et lu au mieux : un champ absent prend sa valeur sûre.
 *
 * `contract` (servi à côté des exemples d'une bannière ou d'un contour) n'est pas lu : l'app dessine un exemple sans
 * image par sa clé depuis le catalogue qu'elle embarque, et un contrat mal formé ne doit pas faire tomber le pack.
 */
@Serializable
data class PublisherShopPack(
    val domain: String,
    val slug: String,
    val name: String? = null,
    val description: String? = null,
    val author: String? = null,
    val builtin: Boolean = false,
    val coverUrl: String? = null,
    val installed: Boolean = false,
    val installCount: Int = 0,
    val removable: Boolean = true,
    val price: Int? = null,
    val owned: Boolean? = null,
    val version: Int? = null,
    val names: JsonObject? = null,
    val requirementPreview: JsonElement? = null,
    @Serializable(with = PublisherShopExampleListSerializer::class)
    val examples: List<PublisherShopExample> = emptyList(),
) {
    val packDomain: PackDomain get() = PackDomain.fromWire(domain)

    /** La boutique de ce pack ; `null` pour un domaine que ce client ne range dans aucune. */
    val shop: PublisherShop? get() = PublisherShop.of(packDomain)

    /** Le résumé de vitrine : les règles de possession, de verrou et d'installation sont celles de la vitrine unique. */
    val summary: ShopPack
        get() = ShopPack(
            slug = slug,
            name = name,
            description = description,
            author = author,
            builtin = builtin,
            coverUrl = coverUrl,
            installed = installed,
            installCount = installCount,
            price = price,
            owned = owned,
            removable = removable,
            names = names,
            requirementPreview = requirementPreview,
        )

    /** Le geste du pack : Télécharger, Supprimer, Acheter, le cadenas, ou rien (un pack non retirable déjà là). */
    val action: PackRowAction get() = PackRowPresentation.of(summary).action

    fun localizedName(language: String): String = summary.localizedName(language)

    fun localizedDescription(language: String): String = summary.localizedDescription(language)

    /** Clé stable d'un pack : deux domaines peuvent porter le même slug. */
    val id: String get() = "$domain.$slug"

    /** Le pack tel que le serveur le dit installé ou non, son compteur suivant (jamais négatif). */
    fun withInstalled(target: Boolean): PublisherShopPack =
        if (target == installed) this
        else copy(installed = target, installCount = (installCount + if (target) 1 else -1).coerceAtLeast(0))
}

object PublisherShopPackListSerializer : LossyListSerializer<PublisherShopPack>(PublisherShopPack.serializer())

@Serializable
data class PublisherShopSection(
    val shop: String,
    @Serializable(with = PublisherShopPackListSerializer::class) val packs: List<PublisherShopPack> = emptyList(),
)

object PublisherShopSectionListSerializer : LossyListSerializer<PublisherShopSection>(PublisherShopSection.serializer())

/**
 * `GET /publishers/:slug/shops` — miroir client de `parsePublisherShops` : une boutique inconnue se retire, un pack
 * illisible aussi, jamais la réponse entière. **Une boutique sans pack est ABSENTE** : son bouton ne s'affiche pas.
 */
@Serializable
data class PublisherShopsResponse(
    val publisher: PackPublisherRef,
    @Serializable(with = PublisherShopSectionListSerializer::class) val shops: List<PublisherShopSection> = emptyList(),
) {
    /** Les boutiques présentes, dans l'ordre canonique, chacune avec au moins un pack. */
    val offered: List<PublisherShop>
        get() = PublisherShop.entries.filter { packs(it).isNotEmpty() }

    /** Les packs d'une boutique ; vide si elle est absente. */
    fun packs(shop: PublisherShop): List<PublisherShopPack> =
        shops.filter { PublisherShop.fromWire(it.shop) == shop }.flatMap { it.packs }

    /**
     * L'échantillon que montre la fiche du créateur : pour chaque famille (bannière, avatar, achievement, stickers),
     * au plus [perFamily] exemples pris pack après pack, chacun avec son pack. Une famille sans exemple est absente.
     */
    fun sample(perFamily: Int = PublisherShopExampleLimits.MAX): List<PublisherSampleFamily> =
        PublisherSampleKind.entries.mapNotNull { kind ->
            val picks = shops.flatMap { it.packs }
                .filter { kind.covers(it.packDomain) }
                .flatMap { pack -> pack.examples.map { PublisherSamplePick(pack, it) } }
                .take(perFamily)
            if (picks.isEmpty()) null else PublisherSampleFamily(kind, picks)
        }

    /** Les gestes d'installation EN VOL ([wanted] : [PublisherShopPack.id] → état voulu), peints sans réécrire la réponse. */
    fun showingInstalls(wanted: Map<String, Boolean>): PublisherShopsResponse =
        if (wanted.isEmpty()) this
        else replacingEach { pack -> wanted[pack.id]?.let(pack::withInstalled) ?: pack }

    /** Le serveur a tranché : son `installed` fait foi pour ce seul pack. */
    fun installSettled(domain: String, slug: String, installed: Boolean): PublisherShopsResponse =
        replacingEach { pack -> if (pack.domain == domain && pack.slug == slug) pack.withInstalled(installed) else pack }

    private fun replacingEach(transform: (PublisherShopPack) -> PublisherShopPack): PublisherShopsResponse =
        copy(shops = shops.map { section -> section.copy(packs = section.packs.map(transform)) })

    companion object {
        /**
         * Le repli d'un ANCIEN serveur, qui répond 404 sur la route : la vitrine unique filtrée par l'éditeur. Elle ne
         * sert pas d'exemples — la rangée montre alors sa couverture ; `null` si aucun pack ne nomme cet éditeur.
         */
        fun fromShop(slug: String, shop: PackShopResponse): PublisherShopsResponse? {
            val mine = shop.domains.flatMap { section ->
                section.packs.filter { it.publisherRef?.slug == slug }.map { section.domain to it }
            }
            val publisher = mine.firstOrNull()?.second?.publisherRef ?: return null
            val packs = mine.map { (domain, pack) -> pack.asPublisherShopPack(domain) }
            val sections = PublisherShop.entries.mapNotNull { shopKind ->
                packs.filter { it.shop == shopKind }.takeIf { it.isNotEmpty() }?.let { PublisherShopSection(shopKind.wire, it) }
            }
            return PublisherShopsResponse(publisher, sections)
        }

        private fun ShopPack.asPublisherShopPack(domain: String) = PublisherShopPack(
            domain = domain,
            slug = slug,
            name = name,
            description = description,
            author = author,
            builtin = builtin,
            coverUrl = coverUrl,
            installed = installed,
            installCount = installCount,
            removable = removable,
            price = price,
            owned = owned,
            names = names,
            requirementPreview = requirementPreview,
        )
    }
}

/** Les quatre familles que l'échantillon d'un créateur montre, dans l'ordre de la demande porteur (2026-12-15). */
enum class PublisherSampleKind(private val domains: Set<PackDomain>) {
    BANNER(setOf(PackDomain.BANNER, PackDomain.BANNER_FRAME)),
    AVATAR(setOf(PackDomain.AVATAR_RING)),
    ACHIEVEMENT(setOf(PackDomain.GLORY_FRAME)),
    STICKER(setOf(PackDomain.STICKER)),
    ;

    fun covers(domain: PackDomain): Boolean = domain in domains

    /** La boutique que la famille ouvre. */
    val shop: PublisherShop
        get() = when (this) {
            BANNER, AVATAR -> PublisherShop.DECORATIONS
            ACHIEVEMENT -> PublisherShop.ACHIEVEMENTS
            STICKER -> PublisherShop.STICKERS
        }
}

data class PublisherSamplePick(val pack: PublisherShopPack, val example: PublisherShopExample) {
    val id: String get() = "${pack.id}.${example.key}"
}

data class PublisherSampleFamily(val kind: PublisherSampleKind, val picks: List<PublisherSamplePick>)

/** `GET /publishers/:slug/page` : l'identité, le site, et le profil qui édite (`null` s'il n'est pas montré). */
@Serializable
data class PackPublisherPage(
    val publisher: PackPublisherRef,
    val owner: PackPublisherOwner? = null,
    val website: String? = null,
) {
    /** Le site, s'il est en `https` seulement : rien d'autre ne s'ouvre depuis la fiche. */
    val safeWebsite: String? get() = website?.trim()?.takeIf { it.startsWith("https://", ignoreCase = true) && it.length > 8 }
}

@Serializable
data class PackPublisherOwner(
    val id: String,
    val username: String,
    val displayName: String? = null,
    val avatar: String? = null,
) {
    val shownName: String get() = displayName?.takeIf { it.isNotBlank() } ?: username
}

/** Les créateurs que nomme la vitrine, chacun une fois, l'éditeur officiel de Meeshy en tête puis dans l'ordre servi. */
fun PackShopResponse.publishers(): List<PackPublisherRef> =
    domains.flatMap { section -> section.packs.mapNotNull { it.publisherRef } }
        .distinctBy { it.slug }
        .sortedBy { if (it.official) 0 else 1 }
