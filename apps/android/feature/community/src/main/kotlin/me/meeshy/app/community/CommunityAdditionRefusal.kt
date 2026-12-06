package me.meeshy.app.community

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import me.meeshy.feature.community.R
import me.meeshy.sdk.model.CommunityAdditionBudget
import me.meeshy.sdk.net.ApiError

internal fun ApiError.communityAdditionRefusal(): CommunityAdditionBudget.Refusal? =
    CommunityAdditionBudget.refusalOf(httpStatus = httpStatus, code = code, limit = limit)

@Composable
internal fun communityAdditionRefusalText(refusal: CommunityAdditionBudget.Refusal): String = when (refusal) {
    is CommunityAdditionBudget.Refusal.TooMany -> stringResource(R.string.community_addition_too_many, refusal.limit)
    CommunityAdditionBudget.Refusal.Throttled -> stringResource(R.string.community_invite_throttled)
}
