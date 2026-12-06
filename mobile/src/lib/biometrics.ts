/**
 * Biometric checks — the thin wrapper over expo-local-authentication.
 * Only the app screens import this; the pure gate decision lives in
 * lib/gate.ts and is what the tests cover (a real fingerprint cannot
 * be tested on CI, and this module cannot even be loaded in Node).
 *
 * `authenticate` deliberately leaves the device fallback ON
 * (disableDeviceFallback is not set): on Android, a user whose
 * fingerprint fails can still use their device PIN or pattern. That
 * is the fallback that keeps the gate from ever locking the owner
 * out — see gate.ts.
 */

import * as LocalAuthentication from "expo-local-authentication";
import type { BiometricCapability } from "./gate";

export async function checkBiometrics(): Promise<BiometricCapability> {
  const [hardware, enrolled] = await Promise.all([
    LocalAuthentication.hasHardwareAsync(),
    LocalAuthentication.isEnrolledAsync(),
  ]);
  return { hardware, enrolled };
}

/** Ask the phone to prove it is the owner. Returns true only on a successful check. */
export async function authenticate(reason: string): Promise<boolean> {
  try {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: reason,
      cancelLabel: "Cancel",
    });
    return result.success;
  } catch {
    return false;
  }
}
