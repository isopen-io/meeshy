package me.meeshy.sdk.model

import kotlinx.serialization.KSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.JsonObject
import me.meeshy.sdk.model.preview.PreviewFieldUpdate
import me.meeshy.sdk.model.preview.PreviewFieldUpdateSerializer

/** `messageLifetimeSeconds` d'une trame : absente, elle n'en parle pas ; nulle, la durée de vie est désactivée (#26334). */
internal object LifetimeSecondsUpdateSerializer :
    KSerializer<PreviewFieldUpdate<Int>> by PreviewFieldUpdateSerializer(Int.serializer())

/** `sharedBackground` d'une trame : absent, elle n'en parle pas ; nul, le fond de tous est retiré (#26356). */
internal object SharedBackgroundUpdateSerializer :
    KSerializer<PreviewFieldUpdate<JsonObject>> by PreviewFieldUpdateSerializer(JsonObject.serializer())
