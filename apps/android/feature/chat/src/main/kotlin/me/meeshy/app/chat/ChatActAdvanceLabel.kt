package me.meeshy.app.chat

import android.content.res.Resources
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.game.GameActAdvance
import me.meeshy.sdk.model.game.MissionDifficulty

/** « Acte II · 3 sur 5 » (#17367), dit par la pastille de synchronisation depuis #25340 — miroir d'iOS et du web. */
internal fun actAdvanceLabel(resources: Resources, advance: GameActAdvance): String =
    resources.getString(R.string.chat_act_advance, resources.getString(advance.difficulty.actName()), advance.progress, advance.target)

private fun MissionDifficulty.actName(): Int = when (this) {
    MissionDifficulty.Easy -> R.string.chat_act_advance_easy
    MissionDifficulty.Medium -> R.string.chat_act_advance_medium
    MissionDifficulty.Hard -> R.string.chat_act_advance_hard
    MissionDifficulty.Gold -> R.string.chat_act_advance_gold
}
