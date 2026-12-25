/**
 * LES DEMANDES DE TRADUCTION QUI DURENT (#26312) — une personne demande un contenu
 * dans une langue, ferme la feuille, l'écran ou l'app, et retrouve sa demande.
 *
 * - Une demande par personne, contenu, version et langue : redemander ne relance
 *   rien tant qu'elle court, et ne refait pas ce qui est prêt.
 * - L'état vient du contenu RANGÉ (`requestedContent.ts`) ; un événement du
 *   pipeline ne fait que dire d'aller le relire.
 * - Le droit de lire se rejoue à chaque lecture : une demande sur un contenu
 *   retiré ou devenu inaccessible se ferme sans rien dire de lui.
 * - Seule la personne qui a demandé est prévenue, et jamais avec un texte.
 */
import { Prisma, type PrismaClient, type TranslationRequest as TranslationRequestRow } from '@meeshy/shared/prisma/client';
import {
  TranslationRequestSchema,
  type TranslationFailureCode,
  type TranslationRequest,
  type TranslationRequestInput,
  type TranslationRequestState,
  type TranslationStage,
} from '@meeshy/shared/types/translation-request';
import { normalizeLanguageForDedup } from '@meeshy/shared/utils/language-normalize';
import {
  TRANSLATION_REQUEST_MAX_SILENCE_MS,
  isTranslationRequestSettled,
  translationRequestKey,
  translationRequestState,
} from '@meeshy/shared/utils/translation-request';
import { isValidObjectId } from '@meeshy/shared/utils/object-id';
import { settledRequestsOnFadingPieces } from './fadingPieces';
import type { LaunchTranslation } from './launchTranslation';
import type { PipelineSignal } from './pipelineSignals';
import { loadRequestedContent, type RequestedContent, type RequestedContentResult, type RequestRefusal } from './requestedContent';

export const TRANSLATION_REQUEST_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const SHARED_LAUNCH_WINDOW_MS = 5 * 60 * 1000;
const SWEEP_AFTER_MS = 60 * 1000;
const SWEEP_BATCH = 200;
const LISTED_REQUESTS = 50;
const REREADS_AT_ONCE = 8;
/** Un événement part avant l'écriture qu'il annonce : on relit après chacun de ces délais. */
const REREAD_DELAYS_MS: readonly number[] = [300, 1_500, 5_000];
const OPEN_STATES: TranslationRequestState[] = ['pending', 'running'];

export type RequestOutcome =
  | { readonly accepted: true; readonly request: TranslationRequest; readonly isNew: boolean }
  | { readonly accepted: false; readonly refusal: RequestRefusal };

type Dependencies = {
  readonly prisma: PrismaClient;
  readonly launch: LaunchTranslation;
  readonly notify: (requesterId: string, request: TranslationRequest) => void;
  readonly onError: (error: unknown) => void;
  /** Ce qu'une demande a donné, une fois : sans contenu ni personne (#26319). */
  readonly onSettled?: (request: TranslationRequest) => void;
  readonly now?: () => Date;
  readonly wait?: (ms: number) => Promise<void>;
};

const REFUSAL_FAILURES: Readonly<Record<RequestRefusal, TranslationFailureCode>> = {
  gone: 'content-gone',
  protected: 'not-allowed',
  encrypted: 'not-allowed',
  'nothing-to-translate': 'content-gone',
  'unsupported-target': 'not-allowed',
  'unsupported-pair': 'unsupported-pair',
  'requester-consent-required': 'consent-required',
};

const SILENT_REFUSALS: ReadonlySet<RequestRefusal> = new Set(['gone', 'protected', 'encrypted', 'nothing-to-translate']);

const isWaiting = ({ state }: TranslationStage): boolean => state === 'pending' || state === 'running';

const failWaiting = (stages: readonly TranslationStage[], failure: TranslationFailureCode): TranslationStage[] =>
  stages.map((stage) => (isWaiting(stage) ? { kind: stage.kind, state: 'failed', failure } : stage));

/** Une fois le travail parti, la première étape qui manque est celle qui court. */
const startFirstWaiting = (stages: readonly TranslationStage[]): TranslationStage[] => {
  const first = stages.findIndex(isWaiting);
  return stages.map((stage, index) => (index === first ? { kind: stage.kind, state: 'running' } : stage));
};

const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

export function servedTranslationRequest(row: TranslationRequestRow): TranslationRequest | null {
  const parsed = TranslationRequestSchema.safeParse({
    target: { kind: row.targetKind, id: row.targetId, ...(row.targetPart ? { part: row.targetPart } : {}) },
    sourceLanguage: row.sourceLanguage,
    targetLanguage: row.targetLanguage,
    contentVersion: row.contentVersion,
    engine: row.engine,
    stages: row.stages,
    state: row.state,
    failure: row.failure,
    requestedAt: row.requestedAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
  return parsed.success ? parsed.data : null;
}

type Progress = {
  readonly stages: readonly TranslationStage[];
  readonly state: TranslationRequestState;
  readonly failure: TranslationFailureCode | null;
};

const progressOf = (stages: readonly TranslationStage[]): Progress => ({
  stages,
  state: translationRequestState(stages),
  failure: stages.find((stage) => stage.failure)?.failure ?? null,
});

type Reread = { readonly failure?: TranslationFailureCode };

/** Au-delà, une demande n'est plus suivie à l'événement : le balayage la conclut. */
const RESUMED_REQUESTS = 5_000;

export class TranslationRequestService {
  private readonly now: () => Date;
  private readonly wait: (ms: number) => Promise<void>;
  /** Les demandes ouvertes, par contenu : un événement qui n'en vise aucune ne coûte aucune lecture. */
  private readonly open = new Map<string, Map<string, string>>();

  private fadingAfter: string | null = null;

  constructor(private readonly deps: Dependencies) {
    this.now = deps.now ?? (() => new Date());
    this.wait = deps.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms).unref()));
  }

  /** Les demandes laissées ouvertes par le processus précédent. */
  async resume(): Promise<void> {
    const rows = await this.deps.prisma.translationRequest.findMany({
      where: { state: { in: OPEN_STATES } },
      orderBy: { updatedAt: 'desc' },
      take: RESUMED_REQUESTS,
    });
    rows.forEach((row) => this.track(row));
  }

  async request(requesterId: string, asked: TranslationRequestInput): Promise<RequestOutcome> {
    // Aucun contenu ne se découpe encore : une `part` inventée ouvrirait une demande de plus pour le même texte.
    const input = { ...asked, target: { kind: asked.target.kind, id: asked.target.id } };
    const targetLanguage = normalizeLanguageForDedup(input.targetLanguage);
    const loaded = await this.load(requesterId, { target: input.target, targetLanguage });
    if (loaded.found === false) return { accepted: false, refusal: loaded.refusal };

    const { content } = loaded;
    const key = translationRequestKey({ target: input.target, contentVersion: content.contentVersion, targetLanguage });
    const opened = await this.openRow({ requesterId, key, target: input.target, targetLanguage, content });
    if (opened.isNew && !isTranslationRequestSettled(opened.row.state as TranslationRequestState)) {
      return this.accepted(await this.start(opened.row, content), true);
    }
    const outcome = this.accepted(opened.row, opened.isNew);
    if (opened.isNew && outcome.accepted) this.deps.onSettled?.(outcome.request);
    return outcome;
  }

  /** Au retour de la personne : ce qui a abouti ou échoué sans elle est déjà conclu dans la réponse. */
  async list(requesterId: string): Promise<TranslationRequest[]> {
    const rows = await this.deps.prisma.translationRequest.findMany({
      where: { requesterId },
      orderBy: { updatedAt: 'desc' },
      take: LISTED_REQUESTS,
    });
    const current = await this.rereadAll(rows);
    return current.flatMap((row) => (row ? servedTranslationRequest(row) ?? [] : [])).filter(({ state }) => state !== 'cancelled');
  }

  async signal(signal: PipelineSignal): Promise<void> {
    const { targetId, language, failure } = signal;
    const open = this.openFor(targetId, language);
    if (open.length === 0) return;
    // Un échec qui ne dit pas sa langue peut être celui d'une autre : il ne conclut
    // que si une seule langue est attendue, sinon le contenu ou le délai tranchera.
    const isAmbiguous =
      signal.outcome === 'failed' && language === undefined && !signal.isForEveryLanguage
      && new Set(open.map(([, wanted]) => wanted)).size > 1;
    const outcome = isAmbiguous ? 'progressed' : signal.outcome;
    await Promise.all(open.map(([id]) => this.follow(id, outcome, failure)));
  }

  async sweep(): Promise<void> {
    const { prisma } = this.deps;
    const now = this.now().getTime();
    const rows = await prisma.translationRequest.findMany({
      where: { state: { in: OPEN_STATES }, updatedAt: { lt: new Date(now - SWEEP_AFTER_MS) } },
      orderBy: { updatedAt: 'asc' },
      take: SWEEP_BATCH,
    });
    await this.rereadAll([...rows, ...(await this.fading())]);
    await prisma.translationRequest.deleteMany({
      where: { updatedAt: { lt: new Date(now - TRANSLATION_REQUEST_RETENTION_MS) } },
    });
  }

  /** Sa panne ne retient ni les délais dépassés ni la fin de conservation. */
  private async fading(): Promise<readonly TranslationRequestRow[]> {
    try {
      const page = await settledRequestsOnFadingPieces(this.deps.prisma, this.fadingAfter);
      this.fadingAfter = page.next;
      return page.requests;
    } catch (error) {
      this.deps.onError(error);
      return [];
    }
  }

  /** Par petits groupes ; une lecture en panne n'emporte ni les autres ni la réponse. */
  private async rereadAll(rows: readonly TranslationRequestRow[]): Promise<(TranslationRequestRow | null)[]> {
    const batch = rows.slice(0, REREADS_AT_ONCE);
    if (batch.length === 0) return [];
    const reread = await Promise.all(
      batch.map((row) =>
        this.reread(row).catch((error: unknown) => {
          this.deps.onError(error);
          return null;
        }),
      ),
    );
    return [...reread, ...(await this.rereadAll(rows.slice(REREADS_AT_ONCE)))];
  }

  private accepted(row: TranslationRequestRow, isNew: boolean): RequestOutcome {
    const request = servedTranslationRequest(row);
    if (!request) throw new Error('Translation request row does not match its contract');
    return { accepted: true, request, isNew };
  }

  private load(
    requesterId: string,
    what: Pick<TranslationRequestInput, 'target' | 'targetLanguage'>,
  ): Promise<RequestedContentResult> {
    if (!isValidObjectId(what.target.id)) return Promise.resolve({ found: false, refusal: 'gone' });
    return loadRequestedContent(this.deps.prisma, { requesterId, ...what, now: this.now() });
  }

  /** Créer d'abord ; l'index unique (personne, clé) arbitre deux demandes simultanées. */
  private async openRow(params: {
    readonly requesterId: string;
    readonly key: string;
    readonly target: TranslationRequestInput['target'];
    readonly targetLanguage: string;
    readonly content: RequestedContent;
  }): Promise<{ readonly row: TranslationRequestRow; readonly isNew: boolean }> {
    const { translationRequest } = this.deps.prisma;
    const { requesterId, key, target, targetLanguage, content } = params;
    const now = this.now();
    const fresh = {
      ...this.written(progressOf(content.stages)),
      sourceLanguage: content.sourceLanguage,
      requestedAt: now,
      updatedAt: now,
    };
    try {
      const row = await translationRequest.create({
        data: {
          requesterId,
          key,
          targetKind: target.kind,
          targetId: target.id,
          targetPart: target.part ?? null,
          contentVersion: content.contentVersion,
          targetLanguage,
          ...fresh,
        },
      });
      this.track(row);
      return { row, isNew: true };
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
    const existing = await translationRequest.findUniqueOrThrow({ where: { requesterId_key: { requesterId, key } } });
    const isOver = existing.state === 'failed' || existing.state === 'partial';
    const isStale = existing.state === 'ready' && progressOf(content.stages).state !== 'ready';
    if (!isOver && !isStale) return { row: await this.reread(existing), isNew: false };

    const { count } = await translationRequest.updateMany({
      where: { id: existing.id, state: existing.state, updatedAt: existing.updatedAt },
      data: fresh,
    });
    const row = await translationRequest.findUniqueOrThrow({ where: { id: existing.id } });
    this.track(row);
    return { row, isNew: count === 1 };
  }

  private async start(row: TranslationRequestRow, content: RequestedContent): Promise<TranslationRequestRow> {
    const isShared = await this.isAlreadyRunning(row);
    if (!isShared && !(await this.launch(row))) return this.save(row, progressOf(failWaiting(content.stages, 'unavailable')));
    const started = await this.save(row, progressOf(startFirstWaiting(content.stages)));
    // La tâche partagée a pu finir pendant l'inscription : son événement est déjà passé.
    return isShared ? this.reread(started) : started;
  }

  private launch(row: TranslationRequestRow): Promise<boolean> {
    const request = servedTranslationRequest(row);
    if (!request) return Promise.resolve(false);
    return this.deps.launch({ target: request.target, targetLanguage: request.targetLanguage }).catch((error: unknown) => {
      this.deps.onError(error);
      return false;
    });
  }

  /** La même traduction, demandée à l'instant par quelqu'un d'autre : une seule tâche sert tout le monde. */
  private async isAlreadyRunning(row: TranslationRequestRow): Promise<boolean> {
    const other = await this.deps.prisma.translationRequest.findFirst({
      where: {
        id: { not: row.id },
        key: row.key,
        state: 'running',
        requestedAt: { gte: new Date(this.now().getTime() - SHARED_LAUNCH_WINDOW_MS) },
      },
      select: { id: true },
    });
    return other !== null;
  }

  private async follow(id: string, outcome: PipelineSignal['outcome'], failure?: TranslationFailureCode): Promise<void> {
    for (const [index, delay] of REREAD_DELAYS_MS.entries()) {
      await this.wait(delay);
      const row = await this.deps.prisma.translationRequest.findUnique({ where: { id } });
      if (!row) return this.untrack(id);
      const isLast = index === REREAD_DELAYS_MS.length - 1;
      // La légende d'une story finit souvent avant ses textes de scène : sa fin n'est pas la leur.
      const isWholeContent = outcome === 'finished' && row.targetKind !== 'story-text';
      const verdict = outcome === 'failed' ? failure : isWholeContent && isLast ? 'unavailable' : undefined;
      const current = await this.reread(row, verdict ? { failure: verdict } : {});
      if (isTranslationRequestSettled(current.state as TranslationRequestState)) return;
    }
  }

  /**
   * Relit le contenu et conclut ce qui peut l'être. `failure` ferme les étapes qui
   * attendent encore ; sans lui, elles attendent jusqu'au délai de silence.
   */
  private async reread(row: TranslationRequestRow, { failure }: Reread = {}): Promise<TranslationRequestRow> {
    const request = servedTranslationRequest(row);
    if (!request) return row;
    const loaded = await this.load(row.requesterId, request);
    if (loaded.found === false) return this.close(row, request, loaded.refusal);

    // Le texte a changé : la demande visait l'ancien, elle s'éteint sans annonce.
    if (loaded.content.contentVersion !== row.contentVersion) {
      return this.forget(row, null);
    }
    const stored = loaded.content.stages;
    if (stored.every((stage) => !isWaiting(stage))) return this.save(row, progressOf(stored));
    if (isTranslationRequestSettled(request.state)) return row;

    const isSilent = this.now().getTime() - row.requestedAt.getTime() > TRANSLATION_REQUEST_MAX_SILENCE_MS;
    const verdict = failure ?? (isSilent ? 'timeout' : undefined);
    return this.save(row, progressOf(verdict ? failWaiting(stored, verdict) : startFirstWaiting(stored)));
  }

  /**
   * Un contenu retiré, protégé ou devenu inaccessible éteint sa demande sans
   * l'annoncer : rien de lui ne doit reparaître. Un autre refus n'efface pas ce
   * qui était déjà conclu.
   */
  private close(row: TranslationRequestRow, request: TranslationRequest, refusal: RequestRefusal): Promise<TranslationRequestRow> {
    const failure = REFUSAL_FAILURES[refusal];
    if (SILENT_REFUSALS.has(refusal)) return this.forget(row, failure);
    if (isTranslationRequestSettled(request.state)) return Promise.resolve(row);
    return this.save(row, progressOf(failWaiting(request.stages, failure)));
  }

  /** La ligne part avec son contenu ; l'app de la personne apprend seulement qu'il n'y a plus rien à attendre. */
  private async forget(row: TranslationRequestRow, failure: TranslationFailureCode | null): Promise<TranslationRequestRow> {
    this.untrack(row.id);
    const { count } = await this.deps.prisma.translationRequest.deleteMany({ where: { id: row.id } });
    const cancelled = { ...row, state: 'cancelled', failure, updatedAt: this.now() };
    const served = servedTranslationRequest(cancelled);
    if (count === 1 && served) this.deps.notify(row.requesterId, served);
    return cancelled;
  }

  private written({ stages, state, failure }: Progress) {
    return { stages: stages as unknown as Prisma.InputJsonValue, state, failure };
  }

  /** N'écrit et n'annonce que ce qui change ; celui qui perd la course relit le gagnant. */
  private async save(row: TranslationRequestRow, progress: Progress): Promise<TranslationRequestRow> {
    const isSettled = isTranslationRequestSettled(progress.state);
    if (isSettled) this.untrack(row.id);
    const before = servedTranslationRequest(row);
    if (before && before.state === progress.state && before.failure === progress.failure && JSON.stringify(before.stages) === JSON.stringify(progress.stages)) return row;

    const { translationRequest } = this.deps.prisma;
    const { count } = await translationRequest.updateMany({
      where: { id: row.id, updatedAt: row.updatedAt },
      data: { ...this.written(progress), updatedAt: this.now() },
    });
    const current = await translationRequest.findUnique({ where: { id: row.id } });
    if (!current) return row;
    const served = servedTranslationRequest(current);
    if (count === 1 && served) this.deps.notify(row.requesterId, served);
    if (count === 1 && served && isSettled && !(before && isTranslationRequestSettled(before.state))) this.deps.onSettled?.(served);
    return current;
  }

  private track(row: TranslationRequestRow): void {
    if (isTranslationRequestSettled(row.state as TranslationRequestState)) return;
    const byId = this.open.get(row.targetId) ?? new Map<string, string>();
    byId.set(row.id, row.targetLanguage);
    this.open.set(row.targetId, byId);
  }

  private untrack(id: string): void {
    this.open.forEach((byId, targetId) => {
      if (byId.delete(id) && byId.size === 0) this.open.delete(targetId);
    });
  }

  private openFor(targetId: string, language: string | undefined): (readonly [id: string, language: string])[] {
    return [...(this.open.get(targetId) ?? [])].filter(([, wanted]) => language === undefined || wanted === language);
  }
}
