import type { XhrLike } from '@/lib/api/xhr-fetch';

/** Le protocole réel de l'objet : open, send, progress…, puis load, ou abort/error. */
export class FakeXhr implements XhrLike {
  status = 0;
  responseText = '';
  readonly upload: { onprogress: ((event: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  readonly sentHeaders: Record<string, string> = {};
  opened: { method: string; url: string } | null = null;
  sentBody: unknown;
  aborted = false;
  open(method: string, url: string): void {
    this.opened = { method, url };
  }
  setRequestHeader(name: string, value: string): void {
    this.sentHeaders[name] = value;
  }
  getAllResponseHeaders(): string {
    return 'content-type: application/json\r\nx-request-id: r1\r\n';
  }
  send(body: unknown): void {
    this.sentBody = body;
  }
  abort(): void {
    this.aborted = true;
    this.onabort?.();
  }
  progress(loaded: number, total: number): void {
    this.upload.onprogress?.({ lengthComputable: true, loaded, total });
  }
  answer(status: number, text: string): void {
    this.status = status;
    this.responseText = text;
    this.onload?.();
  }
}
