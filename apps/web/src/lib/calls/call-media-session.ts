import type { ActiveCall } from './call-store';

export type CallSystemAction = 'hangup' | 'togglemicrophone' | 'togglecamera';

export type CallMediaSessionPort = {
  readonly setActionHandler: (action: string, handler: (() => void) | null) => void;
  readonly setMicrophoneActive?: (active: boolean) => unknown;
  readonly setCameraActive?: (active: boolean) => unknown;
};

export function callSystemActions(_call: Pick<ActiveCall, 'phase' | 'media' | 'screenSharing'>): readonly CallSystemAction[] {
  return [];
}

export function bindCallSystemControls(
  _session: CallMediaSessionPort | undefined,
  _actions: readonly CallSystemAction[],
  _handlers: Readonly<Record<CallSystemAction, () => void>>,
): () => void {
  return () => undefined;
}

export function reflectCallDevices(_session: CallMediaSessionPort | undefined, _state: { readonly micActive: boolean; readonly cameraActive: boolean }): void {}
