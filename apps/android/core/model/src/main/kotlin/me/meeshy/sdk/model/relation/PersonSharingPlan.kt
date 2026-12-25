package me.meeshy.sdk.model.relation

/**
 * Ce que JE partage avec une personne, ligne par ligne de la carte « Je partage » (planche, loi 10). Une ligne que le niveau
 * COMMUN n'ouvre pas est absente ; son seuil est celui de la loi d'accès, jamais une seconde table.
 */
public enum class PersonShare(public val feature: RelationFeature) {
    LOCATION(RelationFeature.LOCATION_TEMPORARY),
    BATTERY(RelationFeature.DEVICE_BATTERY),
    UNREACHABLE(RelationFeature.DEVICE_UNREACHABLE),
    SLEEP(RelationFeature.DEVICE_SLEEP),
    LISTENING(RelationFeature.LISTENING_CATEGORY),
    CALL_AVAILABILITY(RelationFeature.PRESENCE_CALL_AVAILABILITY),
    STEPS(RelationFeature.HEALTH_ACTIVITY),
    MOTION(RelationFeature.DEVICE_MOTION),
    FALL(RelationFeature.HEALTH_FALL),
    PHONE_CALL(RelationFeature.DEVICE_CALL),
    INACTIVITY(RelationFeature.SAFETY_INACTIVITY),
    UNWELL(RelationFeature.HEALTH_UNWELL),
    ;

    public companion object {
        public fun openAt(level: RelationLevel): List<PersonShare> = entries.filter { level >= it.feature.minimumLevel }
    }
}

/** L'écriture d'un interrupteur de « Je reçois », dans le vocabulaire de `PUT /relations/:userId/settings`. */
public sealed interface PersonReceptionWrite {
    public data class Block(val setting: RelationReceptionSetting, val blocked: Boolean) : PersonReceptionWrite

    public data class Subscribe(val subscription: RelationSubscription, val subscribed: Boolean) : PersonReceptionWrite
}

/**
 * Ce que je REÇOIS d'une personne, carte « Je reçois ». Le serveur garde des blocages ; la page dit l'inverse : allumé laisse
 * passer. [BATTERY] n'est pas un interrupteur mais un choix, que porte `BatteryReceiveMode`.
 */
public enum class PersonReception(
    public val feature: RelationFeature,
    private val blocks: RelationReceptionSetting? = null,
    private val subscription: RelationSubscription? = null,
) {
    BRING(RelationFeature.BRING, blocks = RelationReceptionSetting.BRING),
    TALKIE(RelationFeature.TALKIE, blocks = RelationReceptionSetting.TALKIE),
    TOGETHER(RelationFeature.TOGETHER, blocks = RelationReceptionSetting.TOGETHER),
    NEWS(RelationFeature.NOTIFY_NEW_CONTENT, subscription = RelationSubscription.NEWS),
    BATTERY(RelationFeature.DEVICE_BATTERY),
    ;

    /** `null` : rien n'est servi, donc rien à montrer. */
    public fun lets(settings: RelationPersonSettings?): Boolean? = when {
        settings == null -> null
        blocks != null -> !settings.isBlocked(blocks)
        subscription != null -> settings.isSubscribed(subscription)
        else -> null
    }

    public fun write(lets: Boolean): PersonReceptionWrite? = when {
        blocks != null -> PersonReceptionWrite.Block(blocks, blocked = !lets)
        subscription != null -> PersonReceptionWrite.Subscribe(subscription, subscribed = lets)
        else -> null
    }

    public companion object {
        public fun openAt(level: RelationLevel): List<PersonReception> = entries.filter { level >= it.feature.minimumLevel }
    }
}
