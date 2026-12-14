import { invoke } from "@/lib/invoke";
import { removePlainPasswordsForTpmPolicy, requiresWindowsTpm, strictPasswordVault } from "@/services/policy/tpmPolicy";
import { withLeaveLockSuppressed } from "@/services/leaveLockSuppression";

export type SecretState = "none" | "plain" | "sealed";
export type SecretStatus = "ok" | "none" | "cancelled" | "failed" | "invalidated" | "unavailable";
export type KeyProtection = "hardware" | "software" | "unknown";
export interface SecretRead { outcome: SecretStatus; value: string | null }
export interface ExportedSecret { kind: "plain" | "sealed"; value: string }

const tpmArgs = async () => (await requiresWindowsTpm()) ? { requireTpm: true } : {};
const prompting = <T>(cmd: string, args: Record<string, unknown>, fallback: T) =>
  withLeaveLockSuppressed(async () => {
    try {
      const policy = await tpmArgs();
      if ("requireTpm" in policy) await removePlainPasswordsForTpmPolicy();
      return await invoke<T>(cmd, { ...args, ...policy });
    } catch {
      return fallback;
    }
  });

export const secretState = () => invoke<SecretState>("vault_secret_state");
export const sealAvailable = () => invoke<boolean>("vault_secret_seal_available").catch(() => false);
/** Windows only: whether the TPM holds the Hello key. Null elsewhere or when no key exists. */
export const keyProtection = async () => {
  const args = await tpmArgs();
  return ("requireTpm" in args
    ? invoke<KeyProtection | null>("vault_secret_key_protection", args)
    : invoke<KeyProtection | null>("vault_secret_key_protection")).catch(() => null);
};

/** The device's "Remember master password" choice; the backend refuses plain master-password writes while it is off. */
export const keepsPlainPassword = async () =>
  !(await requiresWindowsTpm()) && invoke<boolean>("vault_secret_remembers").catch(() => false);
export const setKeepsPlainPassword = async (on: boolean) => {
  if (on && await requiresWindowsTpm()) return;
  await invoke<void>("vault_secret_set_remembers", { on });
};

export const readSecret = (reason: string) =>
  prompting<SecretRead>("vault_secret_get", { reason }, { outcome: "failed", value: null });

/** Never prompts: null unless the secret is stored in plain form. Throws when the keychain does. */
export async function readPlainSecret(): Promise<string | null> {
  if ((await secretState()) !== "plain") return null;
  if (await strictPasswordVault()) return null;
  const r = await invoke<SecretRead>("vault_secret_get", { reason: "" });
  return r.outcome === "ok" ? r.value : null;
}

/** For unlocking the same account: a sealed secret already holds the password the user just proved. */
export async function rememberPassword(value: string): Promise<void> {
  if ((await secretState()) === "sealed") return;
  if (await requiresWindowsTpm()) {
    await invoke("vault_secret_forget_plain");
    return;
  }
  await invoke("vault_secret_set", { value, reason: "" });
}

export const replacePassword = (value: string, reason: string) =>
  prompting<SecretStatus>("vault_secret_set", { value, reason }, "failed");
export const bindSecret = (value: string, reason: string) =>
  prompting<SecretStatus>("vault_secret_bind", { value, reason }, "failed");
export const unbindSecret = (reason: string) =>
  prompting<SecretStatus>("vault_secret_unbind", { reason }, "failed");

/** For a new account or sign-in: whatever was stored belongs to another password. */
export const storePassword = (value: string) => importSecret({ kind: "plain", value });
export const storeDeviceKey = (hexKey: string) => invoke<void>("vault_secret_store_device_key", { value: hexKey });

export const clearSecret = () => invoke<void>("vault_secret_clear");
export const exportSecret = async () => {
  const args = await strictPasswordVault() ? { requireTpm: true } : undefined;
  return args ? invoke<ExportedSecret | null>("vault_secret_export", args) : invoke<ExportedSecret | null>("vault_secret_export");
};
export const importSecret = async (e: ExportedSecret) => {
  if (e.kind === "plain" && await requiresWindowsTpm()) return clearSecret();
  await invoke<void>("vault_secret_import", { kind: e.kind, value: e.value });
};
