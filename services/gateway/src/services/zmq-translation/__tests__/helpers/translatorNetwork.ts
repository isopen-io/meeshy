/**
 * Un traducteur de test au bout des sockets de la passerelle. Vivant, il lit ce
 * qu'on lui pousse et répond aux pings ; mort, la socket garde ce qu'il n'a pas
 * lu et le lui remet à son retour, comme le fait zeromq.
 */
type Pushed = Readonly<Record<string, unknown>>;

const read = (payload: string | Buffer[]): Pushed =>
  JSON.parse(typeof payload === 'string' ? payload : payload[0].toString()) as Pushed;

class TranslatorNetwork {
  private isAlive = true;
  private isMute = false;
  private sockets: { conflate: boolean; held: Pushed[] }[] = [];
  private consumed: Pushed[] = [];
  private published: Buffer[][] = [];
  private reader: ((frames: Buffer[]) => void) | null = null;

  reset(): void {
    Object.assign(this, { isAlive: true, isMute: false, sockets: [], consumed: [], published: [], reader: null });
  }

  /** Tout ce que le traducteur a lu, pings compris. */
  get read(): readonly Pushed[] {
    return this.consumed;
  }

  get translations(): readonly Pushed[] {
    return this.consumed.filter(({ type }) => type === 'translation');
  }

  /** Ce que les sockets gardent pour lui. */
  get waiting(): readonly Pushed[] {
    return this.sockets.flatMap(({ held }) => held);
  }

  die(): void {
    this.isAlive = false;
  }

  comeBack(): void {
    this.isAlive = true;
    this.sockets.forEach((socket) => socket.held.splice(0).forEach((message) => this.consume(message)));
  }

  /** Ses réponses n'arrivent plus, mais il lit toujours. */
  loseReturnChannel(): void {
    this.isMute = true;
  }

  publish(event: Pushed): void {
    if (this.isMute) return;
    const frames = [Buffer.from(JSON.stringify(event))];
    if (!this.reader) return void this.published.push(frames);
    const deliver = this.reader;
    this.reader = null;
    deliver(frames);
  }

  open(options: { conflate?: boolean } = {}): (payload: string | Buffer[]) => Promise<void> {
    const socket = { conflate: options.conflate === true, held: [] as Pushed[] };
    this.sockets.push(socket);
    return async (payload) => {
      const message = read(payload);
      if (this.isAlive) return this.consume(message);
      if (socket.conflate) socket.held.splice(0);
      socket.held.push(message);
    };
  }

  receive(): Promise<Buffer[]> {
    const next = this.published.shift();
    if (next) return Promise.resolve(next);
    return new Promise((resolve) => {
      this.reader = resolve;
    });
  }

  private consume(message: Pushed): void {
    this.consumed.push(message);
    if (message.type === 'ping') this.publish({ type: 'pong', timestamp: Date.now(), translator_status: 'alive' });
  }
}

export const translatorNetwork = new TranslatorNetwork();

export const zeromqDouble = {
  Push: class {
    readonly send: (payload: string | Buffer[]) => Promise<void>;
    constructor(options?: { conflate?: boolean }) {
      this.send = translatorNetwork.open(options);
    }
    connect(): void {}
    close(): void {}
  },
  Subscriber: class {
    connect(): void {}
    subscribe(): void {}
    receive(): Promise<Buffer[]> {
      return translatorNetwork.receive();
    }
    close(): void {}
  },
};
