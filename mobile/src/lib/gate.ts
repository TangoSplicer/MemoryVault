/**
 * Biometric gate — the pure decision, with no native code.
 *
 * The gate is OFF by default. The vault is local-only and the phone
 * itself is locked, so forcing a fingerprint on first launch would
 * be a new lock the user never asked for; the user turns it on
 * himself from the "Vault lock" section in Settings. Turning it on first proves
 * biometrics work on that phone (see lib/biometrics.ts), so the gate
 * is only ever on where a check has already succeeded once.
 *
 * The one rule that shapes everything here: the gate must never lock
 * the user out of his own data. So when the phone cannot do a
 * biometric check at all — no hardware, or nothing enrolled — the
 * gate is NOT enforced and the app says so plainly, instead of
 * showing a lock screen that can never be passed. The same applies
 * if biometrics are removed after the gate was turned on: the check
 * falls back to the device PIN / pattern first, and only if the
 * phone has neither does the app open with a plain note. A vault
 * the owner cannot open is worse than a vault with a lock that
 * cannot be enforced on that phone.
 */

export interface BiometricCapability {
  /** The phone has biometric hardware (fingerprint / face). */
  hardware: boolean;
  /** At least one fingerprint / face is enrolled. */
  enrolled: boolean;
}

export type GateDecision =
  | "enforce"
  | "off"
  | "no-hardware"
  | "not-enrolled";

/** Decide what the lock screen does, from the gate setting and what the phone can actually do. */
export function gateDecision(
  gateOn: boolean,
  capability: BiometricCapability,
): GateDecision {
  if (!gateOn) return "off";
  if (!capability.hardware) return "no-hardware";
  if (!capability.enrolled) return "not-enrolled";
  return "enforce";
}

/** Plain words for a gate that cannot be enforced, for the lock screen and the Home section. */
export function gateUnavailableMessage(decision: GateDecision): string {
  if (decision === "no-hardware") {
    return "Vault lock is on, but this phone has no fingerprint or face unlock, so the vault opened without it.";
  }
  if (decision === "not-enrolled") {
    return "Vault lock is on, but no fingerprint or face is set up on this phone, so the vault opened without it. Set one up in the phone settings to lock the vault.";
  }
  return "";
}
