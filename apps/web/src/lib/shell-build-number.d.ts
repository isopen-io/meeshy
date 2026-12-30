type Env = Readonly<Record<string, string | undefined>>;

export declare const ANDROID_VERSION_CODE_MAX: number;
export declare function declaredShellBuildNumber(env: Env): number | null;
export declare function shownShellBuildNumber(env: Env): number | null;
