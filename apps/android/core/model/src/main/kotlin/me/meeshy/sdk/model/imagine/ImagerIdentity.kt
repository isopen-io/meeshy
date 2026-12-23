package me.meeshy.sdk.model.imagine

import kotlin.math.floor

/** Ce qui recouvre un nom que la carte tait. Le peintre reçoit alors le mot « Anonyme », jamais le nom. */
enum class CardNameMask(val id: String) {
    BLUR("blur"),
    STRIKE("strike"),
    PARTICLES("particles"),
}

/** Comment un auteur se nomme sur la carte. [id] est l'identifiant partagé avec iOS et le web, écrit dans le format. */
enum class CardIdentity(val id: String, val mask: CardNameMask? = null) {
    NAME("name"),
    HANDLE("handle"),
    ANONYMOUS("anonymous"),
    BLUR("blur", CardNameMask.BLUR),
    STRIKE("strike", CardNameMask.STRIKE),
    PARTICLES("particles", CardNameMask.PARTICLES),
    HIDDEN("hidden"),
    ;

    /** L'auteur se lit-il ? Sinon, ni avatar, ni pseudo, ni nom ailleurs sur la carte. */
    val revealsAuthor: Boolean get() = this == NAME || this == HANDLE

    companion object {
        val DEFAULT: CardIdentity = NAME

        fun of(id: String?): CardIdentity? = entries.firstOrNull { it.id == id }
    }
}

/** Ce que le peintre reçoit à la place d'un auteur. */
data class CardPaintedName(val text: String, val mask: CardNameMask? = null)

data class CardMaskParticle(val x: Double, val y: Double, val radius: Double, val alpha: Double)

/**
 * **Nommer un auteur, ou le taire** (#25964) : un traitement par BLOC, celui de la réponse et celui de la citation. Sous un
 * masque le vrai nom ne quitte jamais cette loi : un flou se défait et une longueur se devine. Loi pure à trois miroirs,
 * vecteurs `packages/shared/fixtures/imager/identity.vectors.json`.
 */
object ImagerIdentity {
    private const val MODULUS = 2_147_483_647L
    private const val MULTIPLIER = 48_271L
    private const val SEED = 7L

    fun offered(handle: String?): List<CardIdentity> = CardIdentity.entries.filter { it != CardIdentity.HANDLE || bare(handle) != null }

    /** `null` : l'auteur n'est pas peint. */
    fun painted(name: String, handle: String?, identity: CardIdentity, anonymousLabel: String): CardPaintedName? = when (identity) {
        CardIdentity.HIDDEN -> null
        CardIdentity.NAME -> CardPaintedName(name)
        CardIdentity.HANDLE -> CardPaintedName(bare(handle)?.let { "@$it" } ?: name)
        CardIdentity.ANONYMOUS, CardIdentity.BLUR, CardIdentity.STRIKE, CardIdentity.PARTICLES -> CardPaintedName(anonymousLabel, identity.mask)
    }

    /** Le traitement d'un format enregistré avant qu'il y en ait un par bloc. */
    fun ofLegacy(showAuthors: Boolean, anonymized: Boolean, usePseudonyms: Boolean): CardIdentity = when {
        !showAuthors -> CardIdentity.HIDDEN
        anonymized -> CardIdentity.ANONYMOUS
        usePseudonyms -> CardIdentity.HANDLE
        else -> CardIdentity.NAME
    }

    /** Les grains d'un nom en particules : les mêmes à chaque peinture, et sans rapport avec le nom. */
    fun maskParticles(width: Double, height: Double): List<CardMaskParticle> {
        val count = floor(width * height / 40 + 0.5).toInt().coerceIn(24, 400)
        val draws = generateSequence(SEED * MULTIPLIER % MODULUS) { it * MULTIPLIER % MODULUS }.map { it.toDouble() / MODULUS }
        return draws.take(count * 4).chunked(4).map { (x, y, radius, alpha) ->
            CardMaskParticle(x * width, y * height, (0.03 + 0.05 * radius) * height, 0.35 + 0.65 * alpha)
        }.toList()
    }

    private fun bare(handle: String?): String? = handle?.trim()?.trimStart('@')?.ifEmpty { null }
}
