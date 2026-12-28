/**
 * #26256 — ce que le VRAI `MeeshySocketIOManager` branche sur l'épiage. Le
 * comportement a ses suites (`ConversationPeekingHandler`, e2e) ; elles montent
 * elles-mêmes les deux registres, donc un fil oublié ici leur échapperait.
 *
 * Fichier neuf : `MeeshySocketIOManager.test.ts` est gelé hors budget.
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { EventEmitter } from 'events';
import { createServer, type Server as HTTPServer } from 'http';
import { MeeshySocketIOManager } from '../MeeshySocketIOManager';
import type { ConversationPeekingHandler } from '../handlers/ConversationPeekingHandler';
import type { ConversationViewingHandler } from '../handlers/ConversationViewingHandler';
import { getSocketRateLimiter } from '../../utils/socket-rate-limiter';

const CONV = 'cccccc0000000000000000f1';
const ANA = '6500000000000000000000a1';

type Wired = {
  readonly io: { readonly close: () => unknown };
  readonly conversationPeekingHandler: ConversationPeekingHandler;
  readonly conversationViewingHandler: ConversationViewingHandler & {
    readonly onOpened: (opening: { socketId: string; userId: string; conversationId: string }) => void;
    readonly onClosed: (conversationIds: readonly string[]) => void;
  };
  readonly authHandler: { readonly emitViewingSnapshots: (socket: unknown) => Promise<void> };
};

describe('le gestionnaire Socket.IO branche l’épiage', () => {
  let httpServer: HTTPServer;
  let manager: MeeshySocketIOManager;
  let wired: Wired;

  beforeAll(() => {
    httpServer = createServer();
    manager = new MeeshySocketIOManager(httpServer, {} as never, new EventEmitter() as never);
    wired = manager as unknown as Wired;
  });
  beforeEach(() => {
    jest.restoreAllMocks();
  });
  afterAll(async () => {
    getSocketRateLimiter().destroy();
    await wired.io.close();
  });

  it('ouvrir la conversation éteint l’épiage du compte', () => {
    const opened = jest.spyOn(wired.conversationPeekingHandler, 'opened').mockReturnValue(undefined);
    const opening = { socketId: 's-1', userId: ANA, conversationId: CONV };
    wired.conversationViewingHandler.onOpened(opening);
    expect(opened).toHaveBeenCalledWith(opening);
  });

  it('refermer la conversation rejuge les aperçus restés ouverts', () => {
    const closed = jest.spyOn(wired.conversationPeekingHandler, 'closed').mockReturnValue(undefined);
    wired.conversationViewingHandler.onClosed([CONV]);
    expect(closed).toHaveBeenCalledWith([CONV]);
  });

  it('la fin d’appartenance éteint l’épiage ET le regard', async () => {
    const peeking = jest.spyOn(wired.conversationPeekingHandler, 'retractPeekingForDepartedMember').mockReturnValue(undefined);
    const viewing = jest.spyOn(wired.conversationViewingHandler, 'retractViewingForDepartedMember').mockResolvedValue(undefined);
    await manager.retractViewingForDepartedMember(CONV, ANA);
    expect(peeking).toHaveBeenCalledWith(CONV, ANA);
    expect(viewing).toHaveBeenCalledWith(CONV, ANA);
  });

  it('l’authentification sert l’instantané de l’épiage, même si celui du regard tombe', async () => {
    const socket = { id: 's-1' };
    jest.spyOn(wired.conversationViewingHandler, 'afterAuthentication').mockRejectedValue(new Error('base muette'));
    const peeking = jest.spyOn(wired.conversationPeekingHandler, 'afterAuthentication').mockResolvedValue(undefined);
    await wired.authHandler.emitViewingSnapshots(socket).catch(() => undefined);
    expect(peeking).toHaveBeenCalledWith(socket);
  });
});
