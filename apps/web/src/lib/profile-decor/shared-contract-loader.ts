import { apiOrigin } from '../api/api-origin';
import { createContractLoader, type ContractLoader } from './contracts';

let shared: ContractLoader | null = null;

/**
 * Le chargeur de contrats de la session — un seul, pour que deux écrans ne
 * redemandent jamais le même contrat. Il vit HORS de `use-decor-designs.ts`
 * (#25610) : le fond d'un fil et les packs n'ont besoin que de lui, jamais du
 * catalogue embarqué des décors que ce module-là importe.
 */
export const sharedContractLoader = (): ContractLoader => (shared ??= createContractLoader({ origin: apiOrigin() }));
