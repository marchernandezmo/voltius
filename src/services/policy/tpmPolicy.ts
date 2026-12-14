import { lockedValue } from "@/stores/policyStore";
import { getPlatform } from "@/utils/platform";
import { invoke } from "@/lib/invoke";
import { TEAM_POLICY_STORAGE_KEY } from "@/stores/teamPolicyStore";
import { canLockVault } from "@/utils/accountMode";

export const WINDOWS_TPM_KEY = "security.requireWindowsTpm";

export async function requiresWindowsTpm(): Promise<boolean> {
  const lock = lockedValue(WINDOWS_TPM_KEY);
  if (!lock.locked || lock.value !== true) return false;
  return windowsOrUnknown();
}

async function windowsOrUnknown(): Promise<boolean> {
  const platform = await getPlatform();
  // The policy is Windows-only; do not quietly skip it if the OS lookup fails.
  return !["android", "ios", "linux", "macos"].includes(platform);
}

/** Used after restoring a saved account's cache, before the webview reloads and hydrates it. */
export async function restoredAccountRequiresWindowsTpm(): Promise<boolean> {
  try {
    const entry = JSON.parse(localStorage.getItem(TEAM_POLICY_STORAGE_KEY) ?? "null");
    return entry?.state?.layer?.policy?.[WINDOWS_TPM_KEY] === true && await windowsOrUnknown();
  } catch {
    // A corrupt cached policy is handled by the policy loader on reload.
    return false;
  }
}

export async function strictPasswordVault(): Promise<boolean> {
  if (!(await requiresWindowsTpm())) return false;
  // A no-password local vault has only its OS-stored device key, not a master password.
  const mode = await invoke<string | null>("keychain_get", { key: "mode" });
  return canLockVault(mode);
}

/** Retry on startup and whenever the effective organization policy changes. */
export async function removePlainPasswordsForTpmPolicy(): Promise<void> {
  if (!(await requiresWindowsTpm())) return;
  const { forgetSavedPlainPasswords } = await import("@/services/savedAccounts");
  const results = await Promise.allSettled([
    strictPasswordVault().then((strict) => strict ? invoke("vault_secret_forget_plain") : undefined),
    forgetSavedPlainPasswords(),
  ]);
  if (results.some((result) => result.status === "rejected")) throw new Error("TPM password cleanup failed");
}
