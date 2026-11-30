/**
 * L'ANCIENNETÉ D'UN APPAREIL gouverne ce qu'il peut faire du compte (#21178,
 * #21181).
 *
 * Elle est celle de SA SESSION SERVEUR (création de la session nommée par le
 * `sid` du JWT), et ne remonte jamais avant la dernière révocation de sécurité
 * valable pour tout le compte. Un appareil neuf attend 48 h pour changer le mot
 * de passe, et 72 h pour fermer toutes les autres sessions ou une session
 * ouverte avant la sienne. Un appareil ancien ferme toujours un appareil
 * récent : un voleur de mot de passe ne peut pas éjecter le titulaire.
 *
 * La passerelle fait foi. Les clients lisent ces durées et les dates servies
 * par `GET /auth/sessions` pour ANTICIPER l'affichage, jamais pour décider.
 */

const HOUR_MS = 60 * 60 * 1000;

export const DEVICE_SENIORITY_DELAYS_MS = {
  changePassword: 48 * HOUR_MS,
  revokeOthers: 72 * HOUR_MS,
} as const;

export const DEVICE_TOO_RECENT_CODE = 'DEVICE_TOO_RECENT' as const;

export type DeviceSeniorityAction = 'change_password' | 'revoke_others';

/** Ce que `GET /auth/sessions` sert en plus, pour l'appareil qui appelle (dates ISO 8601). */
export type DeviceSeniorityDates = {
  readonly seniorityStartedAt: string;
  readonly canChangePasswordAt: string;
  readonly canRevokeOthersAt: string;
};

/** Le corps d'un refus 403 `DEVICE_TOO_RECENT`, au format de `sendError()`. */
export type DeviceTooRecentResponse = {
  readonly success: false;
  readonly error: string;
  readonly message: string;
  readonly code: typeof DEVICE_TOO_RECENT_CODE;
  readonly action: DeviceSeniorityAction;
  readonly availableAt: string;
};

export const deviceTooRecentResponseSchema = {
  type: 'object',
  properties: {
    success: { type: 'boolean', example: false },
    error: { type: 'string' },
    message: { type: 'string' },
    code: { type: 'string', enum: [DEVICE_TOO_RECENT_CODE] },
    action: { type: 'string', enum: ['change_password', 'revoke_others'] },
    availableAt: { type: 'string', format: 'date-time', description: 'When this device may perform the action' },
  },
} as const;

export const deviceSeniorityDatesSchema = {
  seniorityStartedAt: { type: 'string', format: 'date-time', description: 'Start of the calling device seniority: its session creation, or the latest account-wide security revocation if later (#21181)' },
  canChangePasswordAt: { type: 'string', format: 'date-time', description: 'From when the calling device may change the password' },
  canRevokeOthersAt: { type: 'string', format: 'date-time', description: 'From when the calling device may close every other session, or one opened before its own' },
} as const;
