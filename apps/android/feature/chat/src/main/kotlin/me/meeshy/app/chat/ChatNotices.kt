package me.meeshy.app.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import me.meeshy.feature.chat.R
import me.meeshy.ui.component.MeeshySkeletonBox
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyButtonSize
import me.meeshy.ui.motion.staggeredAppear
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

@Composable
internal fun ChatSkeleton() {
    Column(modifier = Modifier.fillMaxSize().padding(MeeshySpacing.lg)) {
        repeat(6) { index ->
            MeeshySkeletonBox(
                modifier = Modifier
                    .padding(vertical = MeeshySpacing.sm)
                    .fillMaxWidth(if (index % 2 == 0) 0.6f else 0.45f)
                    .height(36.dp),
            )
        }
    }
}

/**
 * Header affordance to rejoin a call the local session lost but that is still
 * live server-side (crash/relaunch mid-call). A green success pill — a tap joins
 * the EXISTING call (adopting its server id via the shared auto-answer path), it
 * never places a new one. Parité iOS pill « Rejoindre » (b69509366).
 */
@Composable
internal fun RejoinCallPill(isVideo: Boolean, onClick: () -> Unit) {
    MeeshyButton(
        title = stringResource(R.string.chat_call_rejoin),
        onClick = onClick,
        icon = if (isVideo) Icons.Filled.Videocam else Icons.Filled.Call,
        kind = MeeshyButtonKind.Tinted,
        tint = MeeshyTheme.tokens.success,
        size = MeeshyButtonSize.S36,
        modifier = Modifier.padding(end = MeeshySpacing.sm),
    )
}

@Composable
internal fun ChatNotice(message: String, accentColor: Color, onRetry: (() -> Unit)?) {
    Column(
        modifier = Modifier.fillMaxSize(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Text(
            text = message,
            style = MaterialTheme.typography.bodyMedium,
            color = MeeshyTheme.tokens.textSecondary,
            modifier = Modifier.staggeredAppear(0),
        )
        if (onRetry != null) {
            MeeshyButton(
                title = stringResource(R.string.chat_retry),
                onClick = onRetry,
                kind = MeeshyButtonKind.Accent,
                tint = accentColor,
                size = MeeshyButtonSize.S44,
                modifier = Modifier.padding(top = MeeshySpacing.lg).staggeredAppear(1),
            )
        }
    }
}
