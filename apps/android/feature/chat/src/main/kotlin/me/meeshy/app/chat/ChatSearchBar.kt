package me.meeshy.app.chat

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import me.meeshy.feature.chat.R
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ChatSearchBar(
    search: ChatSearchState,
    accentColor: Color,
    onQueryChange: (String) -> Unit,
    onPrevious: () -> Unit,
    onNext: () -> Unit,
    onClose: () -> Unit,
) {
    TopAppBar(
        navigationIcon = {
            MeeshyGlassButton(
                icon = MeeshyIcons.Close,
                label = stringResource(R.string.chat_search_close),
                onClick = onClose,
                size = MeeshyGlassButtonSize.S36,
                tint = accentColor,
            )
        },
        title = {
            TextField(
                value = search.query,
                onValueChange = onQueryChange,
                singleLine = true,
                placeholder = { Text(stringResource(R.string.chat_search_hint)) },
                modifier = Modifier.fillMaxWidth(),
                colors = TextFieldDefaults.colors(
                    focusedContainerColor = Color.Transparent,
                    unfocusedContainerColor = Color.Transparent,
                    focusedIndicatorColor = Color.Transparent,
                    unfocusedIndicatorColor = Color.Transparent,
                    cursorColor = accentColor,
                ),
            )
        },
        actions = {
            val term = search.query.isNotBlank()
            if (term) {
                Text(
                    text = if (search.hasMatches) {
                        stringResource(R.string.chat_search_count, search.currentPosition, search.matchCount)
                    } else {
                        stringResource(R.string.chat_search_no_results)
                    },
                    style = MaterialTheme.typography.labelMedium,
                    color = MeeshyTheme.tokens.textSecondary,
                    modifier = Modifier.padding(horizontal = MeeshySpacing.xs),
                )
                Row(horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs)) {
                    MeeshyGlassButton(
                        icon = MeeshyIcons.ChevronUp,
                        label = stringResource(R.string.chat_search_previous),
                        onClick = onPrevious,
                        size = MeeshyGlassButtonSize.S36,
                        tint = accentColor,
                        enabled = search.hasMatches,
                    )
                    MeeshyGlassButton(
                        icon = MeeshyIcons.ChevronDown,
                        label = stringResource(R.string.chat_search_next),
                        onClick = onNext,
                        size = MeeshyGlassButtonSize.S36,
                        tint = accentColor,
                        enabled = search.hasMatches,
                    )
                }
            }
        },
    )
}
