/**
 * Pi App Studio login exchange.
 *
 * Cherri Hosting NEVER calls https://api.minepi.com/v2/me for login.
 * The browser sends only a Pi accessToken. App Studio verifies it and
 * returns the only uid/username this app may trust.
 */
import axios from 'axios';

export const APP_STUDIO_LOGIN_URL =
  'https://backend.appstudio-u7cm9zhmha0ruwv8.piappengine.com/pi/auth/v1/login';

export interface AppStudioUser {
  uid: string;
  username: string;
}

export interface AppStudioLoginResult {
  sessionToken: string;
  user: AppStudioUser;
}

export type AppStudioLoginFn = (accessToken: string) => Promise<AppStudioLoginResult>;

async function liveAppStudioLogin(accessToken: string): Promise<AppStudioLoginResult> {
  const response = await axios.post<AppStudioLoginResult>(
    APP_STUDIO_LOGIN_URL,
    { accessToken },
    {
      headers: { 'Content-Type': 'application/json' },
      timeout: 8000,
    },
  );
  const user = response.data?.user;
  if (!user?.uid || !user?.username) {
    throw new Error('App Studio login returned no verified user');
  }
  return {
    sessionToken: response.data.sessionToken,
    user: { uid: user.uid, username: user.username },
  };
}

let loginFn: AppStudioLoginFn = liveAppStudioLogin;

export function exchangeAccessToken(accessToken: string): Promise<AppStudioLoginResult> {
  return loginFn(accessToken);
}

/** Test seam — never used in production. */
export function __setAppStudioLoginFn(fn: AppStudioLoginFn | null): void {
  loginFn = fn ?? liveAppStudioLogin;
}
