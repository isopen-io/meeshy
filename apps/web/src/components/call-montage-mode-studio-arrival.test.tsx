import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import type { CaptureEnv } from "@/lib/calls/call-capture";
import {
  montageCircle,
  type MontageCall,
} from "@/lib/calls/call-montage-circle";
import type { CallMember } from "@/lib/calls/call-store";
import { recorder } from "@/lib/calls/frames/frame-recorder.test-support";
import type { FrameStudioModule } from "@/components/use-montage-frames";
import { loadCallControlsCatalog } from "@/lib/i18n-call-controls-catalog";
import { loadCallStudioCatalog } from "@/lib/i18n-call-studio-catalog";
import { loadFrameUsageCatalog } from "@/lib/i18n-frame-usage-catalog";
import {
  ensureHappyDomRegistered,
  releaseHappyDomIfRegistered,
} from "@/test-support/happy-dom-environment";

import { CallMontageMode } from "./call-montage-mode";

/**
 * L'ATELIER ARRIVE SOUS LE DOIGT (#25708) — à l'ouverture du Montage,
 * l'atelier des cadres n'est pas encore là. Quand il arrive, ses ambiances
 * s'ajoutent au-dessus du carrousel, mais le carrousel des « Classiques »
 * reste LE MÊME nœud : un glissé commencé avant continue, sa position de
 * défilement et le focus clavier restent où ils étaient.
 */

const member = (userId: string, name: string): CallMember => ({
  userId,
  name,
  avatar: null,
  micMuted: false,
  cameraOn: false,
  screenSharing: false,
  weakNetwork: false,
  capturing: false,
  link: "connected",
});

const duo: MontageCall = {
  conversationId: "c1",
  isGroup: false,
  title: "Awa",
  members: { "u-awa": member("u-awa", "Awa") },
};

const circleOf = (call: MontageCall) =>
  montageCircle({
    call,
    viewer: { id: "u-me", handle: "moi", displayName: "Sam" },
    conversation: undefined,
    date: "29 sept. 2026",
  });

const stage = (): Element => {
  const element = document.createElement("div");
  Object.defineProperty(element, "getBoundingClientRect", {
    value: () => ({
      left: 0,
      top: 0,
      width: 400,
      height: 800,
      x: 0,
      y: 0,
      right: 400,
      bottom: 800,
    }),
  });
  return element;
};

describe("CallMontageMode — l’atelier des cadres arrive pendant un geste", () => {
  const globals = globalThis as typeof globalThis & {
    IS_REACT_ACT_ENVIRONMENT?: boolean;
  };
  const loaded: { module: FrameStudioModule | null } = { module: null };

  beforeAll(async () => {
    await loadCallStudioCatalog("fr");
    await loadCallControlsCatalog("fr");
    await loadFrameUsageCatalog("fr");
    loaded.module = await import("@/lib/calls/frames/frame-studio");
    ensureHappyDomRegistered();
    globals.IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterAll(async () => {
    await act(async () => {});
    delete globals.IS_REACT_ACT_ENVIRONMENT;
    await releaseHappyDomIfRegistered();
  });

  const mountHeld = async () => {
    const painted = recorder();
    const env: CaptureEnv = {
      canvas: () => ({
        context: painted.context as CanvasRenderingContext2D,
        image: {} as CanvasImageSource,
      }),
      photo: {
        surface: () => ({
          paint: () => undefined,
          pixels: () => null,
          put: () => undefined,
          encode: async (mime) => new Blob(["jpeg"], { type: mime }),
        }),
      },
      detector: null,
      now: () => new Date(2026, 8, 29, 18, 4, 9),
    };
    const gate: { release: (module: FrameStudioModule) => void } = {
      release: () => undefined,
    };
    const held = new Promise<FrameStudioModule>((resolve) => {
      gate.release = resolve;
    });
    const shown = stage();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () =>
      root.render(
        <CallMontageMode
          language="fr"
          onExit={() => undefined}
          stage={() => shown}
          env={env}
          save={async (files) => ({
            saved: files.length,
            failed: 0,
            cancelled: 0,
          })}
          viewport={() => ({ width: 390, height: 844 })}
          call={duo}
          loadFrames={() => held}
          circleOf={circleOf}
          loadShelf={async () => null}
        />,
      ),
    );
    await act(async () => {});
    const arrive = async () => {
      await act(async () => gate.release(loaded.module as FrameStudioModule));
      await act(async () => {});
    };
    const done = () => {
      act(() => root.unmount());
      host.remove();
    };
    return { host, arrive, done };
  };

  test("le carrousel des classiques garde son nœud, son défilement et le focus quand l’atelier arrive", async () => {
    const view = await mountHeld();
    try {
      const track = () =>
        view.host.querySelector<HTMLElement>(
          "[data-call-mode-carousel] [data-call-row-scroll]",
        );
      const before = track();
      expect(before).not.toBeNull();
      expect(view.host.querySelectorAll("[data-call-frame-mood]")).toHaveLength(
        1,
      );
      const thumb =
        before?.querySelector<HTMLElement>(
          '[data-carousel-item]:not([aria-checked="true"])',
        ) ?? null;
      expect(thumb).not.toBeNull();
      thumb?.focus();
      expect(document.activeElement).toBe(thumb);
      if (before !== null) before.scrollLeft = 37;
      const scrolled = before?.scrollLeft ?? 0;
      await view.arrive();
      expect(
        view.host.querySelectorAll("[data-call-frame-mood]").length,
      ).toBeGreaterThan(1);
      expect(track()).toBe(before);
      expect(before?.isConnected).toBe(true);
      expect(before?.scrollLeft).toBe(scrolled);
      expect(document.activeElement).toBe(thumb);
    } finally {
      view.done();
    }
  });

  test("les ambiances, elles, rouvrent leur carrousel : changer d’étagère ou de portée change ce qu’il montre", async () => {
    const view = await mountHeld();
    try {
      await view.arrive();
      const track = () =>
        view.host.querySelector(
          "[data-call-mode-carousel] [data-call-row-scroll]",
        );
      const classics = track();
      await act(async () =>
        view.host
          .querySelector<HTMLElement>('[data-call-frame-mood="jovial"]')
          ?.click(),
      );
      await act(async () => {});
      const jovial = track();
      expect(jovial).not.toBe(classics);
      await act(async () =>
        view.host
          .querySelector<HTMLElement>("[data-call-frame-scope]")
          ?.click(),
      );
      await act(async () => {});
      expect(track()).not.toBe(jovial);
    } finally {
      view.done();
    }
  });
});
