import { appelNatifMethode, coqueCourante, type CoqueNative } from '@/lib/native-shell';

/**
 * LE CHOIX DE SORTIE AUDIO (D6) — l'API que l'écran d'appel consomme dans la coque : `null` hors coque Android ou
 * sur une coque qui ne déclare pas la méthode. Module à part du pont d'appel (`shell-call-runtime.ts`) : l'écran
 * d'appel le charge à la demande, et sa liste de préchargement n'emporte ni `bindShellCall` ni la navigation d'une
 * notification (#25751).
 */

export const PONT_APPEL = 'MeeshyCall';

export type ShellAudioRoute = 'earpiece' | 'speaker' | 'wired' | 'bluetooth';

export type ShellAudioRoutes = { readonly routes: readonly ShellAudioRoute[]; readonly route: ShellAudioRoute | null };

const ROUTES: readonly ShellAudioRoute[] = ['earpiece', 'speaker', 'wired', 'bluetooth'];

const routesOf = (raw: unknown): ShellAudioRoutes => {
  const payload = (raw ?? {}) as { readonly routes?: unknown; readonly route?: unknown };
  const routes = Array.isArray(payload.routes)
    ? ROUTES.filter((route) => (payload.routes as readonly unknown[]).includes(route))
    : [];
  const route = ROUTES.find((candidate) => candidate === payload.route) ?? null;
  return { routes, route };
};

export async function shellAudioRoutes(coque: CoqueNative | undefined = coqueCourante()): Promise<ShellAudioRoutes | null> {
  const get = coque?.getPlatform?.() === 'android' ? appelNatifMethode(coque, PONT_APPEL, 'getAudioRoutes') : null;
  return get === null ? null : routesOf(await get({}));
}

export async function setShellAudioRoute(
  route: ShellAudioRoute,
  coque: CoqueNative | undefined = coqueCourante(),
): Promise<ShellAudioRoutes | null> {
  const set = coque?.getPlatform?.() === 'android' ? appelNatifMethode(coque, PONT_APPEL, 'setAudioRoute') : null;
  return set === null ? null : routesOf(await set({ route }));
}
