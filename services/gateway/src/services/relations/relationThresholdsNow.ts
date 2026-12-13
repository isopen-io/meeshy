/**
 * LES SEUILS DE CERCLES DE L'ENVIRONNEMENT COURANT (#19838) — site UNIQUE.
 *
 * Le conteneur de staging porte `MEESHY_ENV=staging` et `NODE_ENV=production`, et
 * jamais `DEPLOY_ENV` : lire `DEPLOY_ENV ?? NODE_ENV` servait au staging les seuils
 * de production (4 et 12 semaines). `MEESHY_ENV` décide dès qu'il est posé, par le
 * même prédicat que l'e-mail (`isStagingEnvironment`) ; sans lui, l'ancienne
 * lecture reste, pour ne casser aucun environnement qui posait `DEPLOY_ENV`.
 */
import { relationThresholdsFor, type RelationThresholds } from '@meeshy/shared/utils/relation-levels';
import { isStagingEnvironment } from '../email/staging-marker';

type ThresholdsEnv = Readonly<Partial<Record<'MEESHY_ENV' | 'DEPLOY_ENV' | 'NODE_ENV', string>>>;

const environmentOf = (env: ThresholdsEnv): string | undefined => {
  if (env.MEESHY_ENV === undefined) return env.DEPLOY_ENV ?? env.NODE_ENV;
  return isStagingEnvironment(env.MEESHY_ENV) ? 'staging' : env.MEESHY_ENV;
};

export const relationThresholdsOf = (env: ThresholdsEnv): RelationThresholds => relationThresholdsFor(environmentOf(env));

export const relationThresholdsNow = (): RelationThresholds => relationThresholdsOf(process.env);
