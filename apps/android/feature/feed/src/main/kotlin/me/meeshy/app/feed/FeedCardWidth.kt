package me.meeshy.app.feed

import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import me.meeshy.sdk.model.ImageRequestSizing

/** La largeur que le fil donne à une carte : celle de sa fenêtre, en pixels ([FeedCardImage] élit pour elle). */
@Composable
internal fun feedCardWidthPx(): Int =
    ImageRequestSizing.widthPx(LocalConfiguration.current.screenWidthDp.toFloat(), LocalDensity.current.density)
