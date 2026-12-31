package me.meeshy.sdk.kernel

import com.google.common.truth.Truth.assertThat
import me.meeshy.core.kernel.service.KernelRoute
import me.meeshy.sdk.net.routes.ApiRoutesMe
import org.junit.Test

/**
 * `:core:kernel` ne dépend pas du réseau : il porte ses gabarits. Ce témoin les confronte aux constantes GÉNÉRÉES
 * depuis le manifeste de la passerelle — une route renommée là-bas fait tomber ce témoin, pas l'appel en production.
 */
class KernelRouteParityTest {

    private val generated = mapOf(
        KernelRoute.STATUS to ApiRoutesMe.KERNEL,
        KernelRoute.SETUP_START to ApiRoutesMe.KERNEL_SETUP_START,
        KernelRoute.SETUP_FINISH to ApiRoutesMe.KERNEL_SETUP_FINISH,
        KernelRoute.UNLOCK_START to ApiRoutesMe.KERNEL_UNLOCK_START,
        KernelRoute.UNLOCK_FINISH to ApiRoutesMe.KERNEL_UNLOCK_FINISH,
        KernelRoute.UNLOCK_ABORT to ApiRoutesMe.KERNEL_UNLOCK_ABORT,
        KernelRoute.LOCK to ApiRoutesMe.KERNEL_LOCK,
        KernelRoute.ALERT_POSITION to ApiRoutesMe.KERNEL_ALERT_POSITION,
        KernelRoute.CODE_START to ApiRoutesMe.KERNEL_CODE_START,
        KernelRoute.CODE_FINISH to ApiRoutesMe.KERNEL_CODE_FINISH,
        KernelRoute.FOLDERS to ApiRoutesMe.KERNEL_FOLDERS,
        KernelRoute.FOLDERS_RECOVERY to ApiRoutesMe.KERNEL_FOLDERS_RECOVERY,
        KernelRoute.SETUP_TRIAL to ApiRoutesMe.KERNEL_SETUP_TRIAL,
        KernelRoute.CODE_TRIAL to ApiRoutesMe.KERNEL_CODE_TRIAL,
        KernelRoute.ITEMS to ApiRoutesMe.KERNEL_ITEMS,
        KernelRoute.ITEM to ApiRoutesMe.KERNEL_ITEMS_BY_ID,
        KernelRoute.ITEM_COMMIT to ApiRoutesMe.KERNEL_ITEMS_BY_ID_COMMIT,
        KernelRoute.ITEM_PART to ApiRoutesMe.KERNEL_ITEMS_BY_ID_PARTS_BY_N,
        KernelRoute.ITEMS_MOVE to ApiRoutesMe.KERNEL_ITEMS_MOVE,
        KernelRoute.DEPOSIT_KEYS to ApiRoutesMe.KERNEL_DEPOSIT_KEYS,
        KernelRoute.DEPOSIT_SETTING to ApiRoutesMe.KERNEL_DEPOSIT_SETTING,
        KernelRoute.DEPOSITS to ApiRoutesMe.KERNEL_DEPOSITS,
        KernelRoute.DEPOSIT to ApiRoutesMe.KERNEL_DEPOSITS_BY_ID,
        KernelRoute.DEPOSIT_COMMIT to ApiRoutesMe.KERNEL_DEPOSITS_BY_ID_COMMIT,
        KernelRoute.DEPOSIT_PART to ApiRoutesMe.KERNEL_DEPOSITS_BY_ID_PARTS_BY_N,
        KernelRoute.DEPOSITS_UNCONVERTED to ApiRoutesMe.KERNEL_DEPOSITS_UNCONVERTED,
        KernelRoute.DEPOSITS_CONVERT to ApiRoutesMe.KERNEL_DEPOSITS_CONVERT,
        KernelRoute.DEPOSITS_DISCARD to ApiRoutesMe.KERNEL_DEPOSITS_DISCARD,
        KernelRoute.ATTEMPTS to ApiRoutesMe.KERNEL_ATTEMPTS,
        KernelRoute.DESTROY to ApiRoutesMe.KERNEL_DESTROY,
        KernelRoute.DESTROY_CONFIRM to ApiRoutesMe.KERNEL_DESTROY_CONFIRM,
        KernelRoute.MEDIA_LIBRARY to ApiRoutesMe.MEDIA_LIBRARY,
    )

    @Test
    fun `chaque route du coffre a sa constante générée`() {
        assertThat(generated.keys).containsExactlyElementsIn(KernelRoute.entries)
    }

    @Test
    fun `chaque gabarit est celui que la passerelle sert`() {
        generated.forEach { (route, constant) -> assertThat(route.template).isEqualTo(constant) }
    }
}
