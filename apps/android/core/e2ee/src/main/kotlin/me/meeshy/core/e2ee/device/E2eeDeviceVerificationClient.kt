package me.meeshy.core.e2ee.device

import me.meeshy.core.e2ee.verification.DeviceVerificationMessage
import me.meeshy.core.e2ee.verification.DeviceVerificationPage
import me.meeshy.core.e2ee.verification.DeviceVerificationSent
import me.meeshy.core.e2ee.verification.DeviceVerificationTarget

/**
 * Le client du relais de la confirmation d'un appareil par code (spec 2026-11-17 § 5.2) : `POST` dépose un message pour mes
 * autres appareils, `GET` lit ceux qui sont adressés à CETTE génération, `POST …/ack` retire ceux qu'elle a traités. Il ne
 * connaît ni libsignal ni le coffre : les messages sont publics par construction. Un refus lève
 * [me.meeshy.core.e2ee.wire.E2eeRemoteException] avec son code stable.
 */
public interface E2eeDeviceVerificationClient {
    public suspend fun send(to: DeviceVerificationTarget, message: DeviceVerificationMessage): DeviceVerificationSent
    public suspend fun list(after: String?): DeviceVerificationPage
    public suspend fun acknowledge(ids: List<String>): Int
}
