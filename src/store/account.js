// Your own sign-in credentials (password and authenticator-app 2FA), kept in Settings → Security.
// Browser mode: the password is stored as a salted PBKDF2 hash (see data/storage/secrets.js), never as text.
// Server mode: the server keeps the password (scrypt) and checks it; nothing password-related is stored here.
import { hashSecret, verifySecret } from '../data/storage/secrets';
import { isServerMode, serverApi } from '../data/storage';

/** Password of the sample account until you set your own in Settings → Security. */
export const DEMO_PASSWORD = 'demo1234';
export const MIN_PASSWORD = 8;

export const securityOf = (state) => state.settings?.security || {};

/** Is `plain` your current password? */
export async function checkPassword(state, plain) {
  if (isServerMode()) return serverApi.verifyPassword(plain).catch(() => false);
  const stored = securityOf(state).passwordHash;
  return stored ? verifySecret(plain, stored) : plain === DEMO_PASSWORD;
}

/**
 * Change your password. Browser mode: returns a settings patch to save. Server mode: the server changes it
 * (and signs out your other devices) and this returns null; throws with the server's message on failure.
 */
export async function changeOwnPassword(state, current, next) {
  if (isServerMode()) { await serverApi.changePassword(current, next); return null; }
  return passwordPatch(state, next);
}

/** Settings patch that sets a new password. */
export async function passwordPatch(state, plain) {
  return { security: { ...securityOf(state), passwordHash: await hashSecret(plain), passwordChangedAt: Date.now() } };
}

/** 2FA is on and set up (has a secret to check codes against). */
// On a server the secret stays there: the browser only learns that one is set (totpSet).
export const twoFactorOn = (state) => !!(securityOf(state).twoFactor && (securityOf(state).totpSecret || securityOf(state).totpSet));

/** The organization requires 2FA and you haven't set it up yet. */
export const twoFactorMissing = (state) => !!state.org?.policies?.twoFactor && !twoFactorOn(state);
