export const REQUIRED_FRONTEND_ENV_VARS = [
  'NEXT_PUBLIC_API_URL',
  'NEXT_PUBLIC_STELLAR_NETWORK',
] as const;

export type FrontendEnvironment = Readonly<Record<string, string | undefined>>;

export interface WorldIdConfig {
  appId: `app_${string}`;
  action: string;
}

export function validateFrontendEnv(env: FrontendEnvironment = process.env): void {
  const missing = REQUIRED_FRONTEND_ENV_VARS.filter((key) => !env[key]?.trim());

  if (missing.length > 0) {
    throw new Error(`Missing required frontend environment variables: ${missing.join(', ')}`);
  }
}

/**
 * Returns the World ID widget configuration when both `NEXT_PUBLIC_WORLD_ID_APP_ID`
 * (prefixed with `app_`) and `NEXT_PUBLIC_WORLD_ID_ACTION` are configured.
 *
 * Returns `null` when either variable is unset or invalid so the UI stays
 * feature-flagged off without errors.
 */
export function getWorldIdConfig(env?: FrontendEnvironment): WorldIdConfig | null {
  const rawAppId = env ? env.NEXT_PUBLIC_WORLD_ID_APP_ID : process.env.NEXT_PUBLIC_WORLD_ID_APP_ID;
  const rawAction = env ? env.NEXT_PUBLIC_WORLD_ID_ACTION : process.env.NEXT_PUBLIC_WORLD_ID_ACTION;

  const appId = rawAppId?.trim();
  const action = rawAction?.trim();

  if (!appId || !action || !appId.startsWith('app_')) {
    return null;
  }

  return {
    appId: appId as `app_${string}`,
    action,
  };
}
