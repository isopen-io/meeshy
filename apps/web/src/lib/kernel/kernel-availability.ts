/**
 * Une passerelle qui ne connaît pas `/me/kernel` : le Kernel est ABSENT, jamais en panne (#22601). Retenu six heures, en
 * mémoire : un 404 de route ne se redemande pas à chaque écran, et un déploiement finit par se voir. Une panne, un refus ou
 * l'absence de réseau n'apprennent rien.
 */
export type KernelAvailability = {
  isAbsent(): boolean;
  learnAbsent(): void;
  learnServed(): void;
  /** L'essai d'un code a déjà répondu : son absence soudaine n'est plus une passerelle ancienne, c'est un refus. */
  knowsTrial(): boolean;
  learnTrial(): void;
};

export const KERNEL_ABSENCE_MS = 6 * 60 * 60 * 1000;

export function createKernelAvailability(now: () => number = Date.now): KernelAvailability {
  let absentSince: number | null = null;
  let hasTrial = false;
  return {
    isAbsent: () => absentSince !== null && now() - absentSince < KERNEL_ABSENCE_MS,
    learnAbsent: () => {
      absentSince = now();
    },
    learnServed: () => {
      absentSince = null;
    },
    knowsTrial: () => hasTrial,
    learnTrial: () => {
      hasTrial = true;
    },
  };
}
