import { codePasses, codeRejection, type KernelCodeRejection } from './kernel-code-rules';
import { KERNEL_FOLDER_ORDER, type KernelCategory, type KernelCodeKind } from './kernel-wire';

export type SetupStep = 'welcome' | 'kind' | 'code' | 'confirm' | 'consent' | 'categories' | 'folder-code' | 'folder-confirm' | 'creating' | 'interrupted' | 'pending' | 'unposed' | 'ready';

/** La création guidée, mêmes étapes et mêmes retours que `KernelSetupFlow` d'iOS. Les codes n'y vivent que le temps de créer. */
export type KernelSetup = {
  readonly step: SetupStep;
  readonly page: number;
  readonly kind: KernelCodeKind;
  readonly draft: string;
  readonly code: string;
  readonly mismatch: boolean;
  readonly rejection: KernelCodeRejection | null;
  readonly consented: boolean;
  readonly chosen: readonly KernelCategory[];
  readonly folderDraft: string;
  readonly folderCodes: ReadonlyMap<KernelCategory, string>;
  /** Les dossiers dont le code choisi n'a pas été posé, et n'est plus tenu : l'écran le dit. */
  readonly unposed: readonly KernelCategory[];
  /** La création a pu aboutir sans qu'on le sache : on ne dit pas « rien n'a été créé ». */
  readonly unconfirmed: boolean;
};

export const SETUP_PAGES = 4;
export const SETUP_NUMBERED: readonly SetupStep[] = ['kind', 'code', 'confirm', 'consent', 'categories'];

export const NEW_SETUP: KernelSetup = {
  step: 'welcome',
  page: 0,
  kind: 'alphanumeric',
  draft: '',
  code: '',
  mismatch: false,
  rejection: null,
  consented: false,
  chosen: [],
  folderDraft: '',
  folderCodes: new Map(),
  unposed: [],
  unconfirmed: false,
};

export type SetupEvent =
  | { readonly type: 'page'; readonly page: number }
  | { readonly type: 'begin' }
  | { readonly type: 'kind'; readonly kind: KernelCodeKind }
  | { readonly type: 'continue' }
  | { readonly type: 'code'; readonly code: string; readonly names: readonly string[] }
  | { readonly type: 'confirm'; readonly code: string }
  | { readonly type: 'restart' }
  | { readonly type: 'consent'; readonly consented: boolean }
  | { readonly type: 'folder'; readonly category: KernelCategory }
  | { readonly type: 'skip-categories' }
  | { readonly type: 'folder-code'; readonly code: string }
  | { readonly type: 'folder-confirm'; readonly code: string }
  | { readonly type: 'back' }
  | { readonly type: 'left' }
  | { readonly type: 'retry' }
  | { readonly type: 'created'; readonly remaining: ReadonlyMap<KernelCategory, string> }
  /** Créé, mais refermé avant de poser les codes de dossier. */
  | { readonly type: 'created-but-locked' }
  | { readonly type: 'not-created'; readonly unconfirmed: boolean }
  | { readonly type: 'done' };

/** Le dossier dont on choisit le code maintenant. */
export const folderOf = ({ chosen, folderCodes }: KernelSetup): KernelCategory | null => KERNEL_FOLDER_ORDER.find((category) => chosen.includes(category) && !folderCodes.has(category)) ?? null;

const onward = (setup: KernelSetup): KernelSetup => ({ ...setup, folderDraft: '', mismatch: false, rejection: null, step: folderOf(setup) === null ? 'creating' : 'folder-code' });

function next(setup: KernelSetup): KernelSetup {
  if (setup.step === 'kind') return { ...setup, step: 'code' };
  if (setup.step === 'consent') return setup.consented ? { ...setup, step: 'categories' } : setup;
  return setup.step === 'categories' ? onward({ ...setup, folderCodes: new Map() }) : setup;
}

const BACK: Readonly<Partial<Record<SetupStep, SetupStep>>> = {
  kind: 'welcome',
  code: 'kind',
  confirm: 'code',
  consent: 'code',
  categories: 'consent',
  'folder-code': 'categories',
  'folder-confirm': 'folder-code',
  interrupted: 'categories',
};

export const canGoBack = ({ step }: KernelSetup): boolean => BACK[step] !== undefined;

const back = (setup: KernelSetup): KernelSetup => {
  const step = BACK[setup.step];
  if (step === undefined) return setup;
  return { ...setup, step, mismatch: false, rejection: null, folderDraft: '', ...(step === 'code' ? { draft: setup.code } : {}), ...(step === 'categories' ? { folderCodes: new Map() } : {}) };
};

/** Une fois la création partie, quitter la page ne la défait pas : le coffre s'en charge. */
const survivesLeaving = ({ step }: KernelSetup): boolean => step === 'creating' || step === 'unposed' || step === 'ready';

/** Les codes de dossier s'oublient, jamais en silence : on garde le nom des dossiers qui restent sous le code du Kernel. */
const forgetFolderCodes = ({ folderCodes }: KernelSetup): KernelSetup => (folderCodes.size === 0 ? NEW_SETUP : { ...NEW_SETUP, step: 'unposed', unposed: [...folderCodes.keys()] });

export function setupReducer(setup: KernelSetup, event: SetupEvent): KernelSetup {
  switch (event.type) {
    case 'page':
      return { ...setup, page: Math.min(Math.max(event.page, 0), SETUP_PAGES - 1) };
    case 'begin':
      return { ...setup, step: 'kind' };
    case 'kind':
      return event.kind === setup.kind ? setup : { ...setup, kind: event.kind, draft: '', code: '' };
    case 'continue':
      return next(setup);
    case 'code':
      return codePasses(event.code, setup.kind, event.names) ? { ...setup, code: event.code, draft: '', mismatch: false, step: 'confirm' } : setup;
    case 'confirm':
      return event.code === setup.code ? { ...setup, mismatch: false, step: 'consent' } : { ...setup, mismatch: true };
    case 'restart':
      return { ...setup, step: 'code', draft: '', code: '', mismatch: false };
    case 'consent':
      return { ...setup, consented: event.consented };
    case 'folder':
      return { ...setup, chosen: setup.chosen.includes(event.category) ? setup.chosen.filter((category) => category !== event.category) : [...setup.chosen, event.category] };
    case 'skip-categories':
      return { ...setup, chosen: [], folderCodes: new Map(), step: 'creating' };
    case 'folder-code': {
      const rejection = codeRejection(event.code);
      return rejection === null ? { ...setup, folderDraft: event.code, rejection: null, mismatch: false, step: 'folder-confirm' } : { ...setup, rejection, mismatch: false };
    }
    case 'folder-confirm': {
      const category = folderOf(setup);
      if (category === null || event.code !== setup.folderDraft) return { ...setup, folderDraft: '', mismatch: true, step: 'folder-code' };
      return onward({ ...setup, folderCodes: new Map([...setup.folderCodes, [category, event.code]]) });
    }
    case 'back':
      return back(setup);
    case 'left':
      if (setup.step === 'pending') return forgetFolderCodes(setup);
      return survivesLeaving(setup) ? setup : NEW_SETUP;
    case 'created-but-locked':
      return forgetFolderCodes(setup);
    case 'retry':
      return { ...setup, step: 'creating' };
    case 'created':
      return { ...NEW_SETUP, folderCodes: event.remaining, step: event.remaining.size > 0 ? 'pending' : 'ready' };
    case 'not-created':
      return { ...setup, step: 'interrupted', unconfirmed: event.unconfirmed };
    case 'done':
      return NEW_SETUP;
  }
}
