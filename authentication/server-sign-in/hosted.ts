// Whether a server runs hosted or on the dev Mac, with no imports, so a piece that is not a Hono server (the model
// asker, app-kit/server/ask-model) reads the same answer as the sign-in settings do.

/** The variables that say the server is hosted rather than on the dev Mac: any of Railway's, or a production build. */
export const RAILWAY_NAMES = ['RAILWAY_ENVIRONMENT', 'RAILWAY_ENVIRONMENT_NAME', 'RAILWAY_PROJECT_ID'];

/** Whether the environment says this server runs hosted rather than on the dev Mac. */
export function isHosted(env: Record<string, string | undefined>): boolean {
  return RAILWAY_NAMES.some((name) => Boolean(env[name]?.trim())) || env.NODE_ENV === 'production';
}
