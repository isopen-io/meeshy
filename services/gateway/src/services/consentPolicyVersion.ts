import { CONSENT_POLICY_VERSION_DEFAULT } from '@meeshy/shared/types/consents';

/**
 * La politique EN VIGUEUR, celle que tout accord cite (`routes/me/consents.ts`). Une variable
 * d'environnement la fait évoluer sans redéployer le code ; la valeur par défaut date le lot.
 */
export const CONSENT_POLICY_VERSION = process.env.CONSENT_POLICY_VERSION || CONSENT_POLICY_VERSION_DEFAULT;
