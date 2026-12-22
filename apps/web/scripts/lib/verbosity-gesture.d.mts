export type VerbosityStep = { readonly tap: string } | { readonly type: string; readonly text: string } | { readonly waitFor: string };
export type VerbosityGestureView = { readonly name: string; readonly path: string; readonly scope?: string; readonly steps?: readonly VerbosityStep[] };
type GestureLocator = {
  readonly first: () => {
    readonly click: () => Promise<unknown>;
    readonly fill: (text: string) => Promise<unknown>;
    readonly waitFor: () => Promise<unknown>;
  };
};
export declare function gestureProblems(views: readonly VerbosityGestureView[]): readonly string[];
export declare function playGesture(page: { readonly locator: (selector: string) => GestureLocator }, steps: readonly VerbosityStep[] | undefined): Promise<void>;
