import type { ReactElement } from "react";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
} from "bun:test";

import { sessionStore } from "@/lib/api/session";
import { loadInterfaceCatalog } from "@/lib/i18n-catalog";
import { createActMounter } from "@/test-support/act-mount";
import { isolateSessionStore } from "@/test-support/session-isolation";
import {
  ensureHappyDomRegistered,
  releaseHappyDomIfRegistered,
} from "@/test-support/happy-dom-environment";

import { ProfileHeaderBar } from "./profile-sections";
import { ProfileTopBar } from "./user-profile";

isolateSessionStore();

const globals = globalThis as typeof globalThis & {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
};
const view = () =>
  window as Window & {
    readonly happyDOM?: { readonly setURL: (url: string) => void };
  };
const stubNavigation = (canGoBack: boolean) =>
  Object.defineProperty(window, "navigation", {
    value: { canGoBack },
    configurable: true,
  });
const mounter = createActMounter();
const noop = () => {};

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog("fr");
});

afterEach(() => {
  mounter.unmountAll();
  Reflect.deleteProperty(window, "navigation");
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const backSpy = () => {
  const calls: number[] = [];
  const original = window.history.back.bind(window.history);
  window.history.back = () => {
    calls.push(1);
  };
  return { calls, restore: () => (window.history.back = original) };
};

type Screen = {
  readonly name: string;
  readonly at: string;
  readonly element: () => ReactElement;
};

const screens: readonly Screen[] = [
  {
    name: "la fiche d’un autre (/u/)",
    at: "http://localhost/u/kwame-mensah",
    element: () => <ProfileTopBar title="Kwame Mensah" />,
  },
  {
    name: "mon profil (/me)",
    at: "http://localhost/me",
    element: () => (
      <ProfileHeaderBar
        language="fr"
        editing={false}
        saving={false}
        ready
        onEdit={noop}
        onCancel={noop}
        onSave={noop}
      />
    ),
  },
];

async function tapBack(screen: Screen) {
  sessionStore.getState().establish({
    user: { id: "u-lecteur", username: "lecteur", displayName: "Lecteur" },
    token: "t",
    sessionToken: "s",
    expiresIn: 3600,
  });
  view().happyDOM?.setURL(screen.at);
  const host = await mounter.mount(screen.element());
  const before = window.history.length;
  await mounter.click(host.querySelector<HTMLElement>("header a[aria-label]"));
  return { pushed: window.history.length - before };
}

for (const screen of screens) {
  describe(`le chevron de ${screen.name} rend l’écran d’origine, comme iOS`, () => {
    test("arrivé depuis un fil ou une notification, il recule l’historique", async () => {
      stubNavigation(true);
      const spy = backSpy();
      const { pushed } = await tapBack(screen);
      spy.restore();
      expect(spy.calls).toHaveLength(1);
      expect(pushed).toBe(0);
    });

    test("ouvert directement, il remplace l’adresse par la liste sans rien empiler", async () => {
      stubNavigation(false);
      const spy = backSpy();
      const { pushed } = await tapBack(screen);
      spy.restore();
      expect(spy.calls).toHaveLength(0);
      expect(pushed).toBe(0);
      expect(window.location.pathname).toBe("/chats");
    });
  });
}

describe("le chevron d’un visiteur sans compte sur la fiche publique (#19169)", () => {
  const asVisitor = () => sessionStore.setState({ session: { status: "anonymous" } });

  async function tapBackAsVisitor() {
    asVisitor();
    view().happyDOM?.setURL("http://localhost/u/kwame-mensah");
    const host = await mounter.mount(<ProfileTopBar title="Kwame Mensah" />);
    const control = host.querySelector<HTMLElement>(
      'header a[aria-label], header button[aria-label]',
    );
    expect(control?.getAttribute("aria-label")).toBe("Retour");
    expect(
      host.querySelector('header a[href="/chats"], header a[href^="/login"]'),
    ).toBeNull();
    const before = window.history.length;
    await mounter.click(control);
    return { host, pushed: window.history.length - before };
  }

  test("arrivé depuis un autre écran, il recule l’historique", async () => {
    stubNavigation(true);
    const spy = backSpy();
    const { pushed } = await tapBackAsVisitor();
    spy.restore();
    expect(spy.calls).toHaveLength(1);
    expect(pushed).toBe(0);
    expect(window.location.pathname).toBe("/u/kwame-mensah");
  });

  test("ouvert directement, il remplace l’adresse par l’accueil public, jamais la connexion", async () => {
    stubNavigation(false);
    const spy = backSpy();
    const { pushed } = await tapBackAsVisitor();
    spy.restore();
    expect(spy.calls).toHaveLength(0);
    expect(pushed).toBe(0);
    expect(window.location.pathname).toBe("/");
  });
});

for (const screen of screens) {
  describe(`le retour de ${screen.name} a la forme de tous les retours`, () => {
    test("il se nomme « Retour » et porte le disque de tête commun", async () => {
      view().happyDOM?.setURL(screen.at);
      const host = await mounter.mount(screen.element());
      const back = host.querySelector<HTMLElement>("header a[aria-label]");
      expect(back?.getAttribute("aria-label")).toBe("Retour");
      expect(back?.classList.contains("chrome-action")).toBe(true);
      expect(host.querySelector("header h1")?.classList.contains("text-body")).toBe(true);
    });
  });
}
