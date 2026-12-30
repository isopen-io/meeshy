/**
 * LA CONFIGURATION DU PUSH NAVIGATEUR (#7306). Les cinq valeurs sont publiques et posées à la construction ; qu'une
 * seule manque, et la fonction est absente : ni erreur, ni demande de permission qui ne servirait à rien.
 */
export type WebPushConfig = {
  readonly apiKey: string;
  readonly projectId: string;
  readonly messagingSenderId: string;
  readonly appId: string;
  readonly vapidKey: string;
};

export type WebPushBuildEnv = {
  readonly VITE_FIREBASE_API_KEY?: string;
  readonly VITE_FIREBASE_PROJECT_ID?: string;
  readonly VITE_FIREBASE_MESSAGING_SENDER_ID?: string;
  readonly VITE_FIREBASE_APP_ID?: string;
  readonly VITE_FIREBASE_VAPID_KEY?: string;
  readonly [key: string]: string | undefined;
};

export function resolveWebPushConfig(env: WebPushBuildEnv): WebPushConfig | null {
  const config: WebPushConfig = {
    apiKey: env.VITE_FIREBASE_API_KEY?.trim() ?? '',
    projectId: env.VITE_FIREBASE_PROJECT_ID?.trim() ?? '',
    messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() ?? '',
    appId: env.VITE_FIREBASE_APP_ID?.trim() ?? '',
    vapidKey: env.VITE_FIREBASE_VAPID_KEY?.trim() ?? '',
  };
  return Object.values(config).includes('') ? null : config;
}
