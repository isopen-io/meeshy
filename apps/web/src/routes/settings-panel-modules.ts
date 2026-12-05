/**
 * **LES MODULES DES VOLETS DES RÉGLAGES** (#21807) — un seul site par volet :
 * l'écran les charge à l'ouverture (`lazy`), et la rangée qui y mène les
 * précharge dès le `pointerdown`, avant que le doigt ne se lève.
 */
export const loadSecurityPanel = () => import('@/routes/settings-security');
export const loadE2eeDevicesPanel = () => import('@/routes/settings-e2ee-devices');
export const loadPacksPanel = () => import('@/routes/settings-packs');
export const loadLicencesPanel = () => import('@/routes/settings-licences');
export const loadVoletsPanel = () => import('@/routes/settings-volets');
