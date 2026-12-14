import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { resetPolicy, withTeamPolicy } from "@/test/policy";
import { routeVaultSecret } from "@/test/vaultSecretRoute";
import type { KeyProtection } from "./vaultSecret";

const h = vi.hoisted(() => ({
  invoke: vi.fn(),
  store: {} as Record<string, string | null>,
  protection: "hardware" as KeyProtection | null,
  platform: "windows",
  verify: vi.fn(async () => "ok"),
  open: vi.fn(async () => "ok"),
  forgetSaved: vi.fn(async () => {}),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: h.invoke }));
vi.mock("@/utils/platform", async () => ({
  ...await vi.importActual<typeof import("@/utils/platform")>("@/utils/platform"),
  getPlatform: async () => h.platform,
}));
vi.mock("@/services/account", () => ({
  getAccountMode: async () => h.store.mode,
  openWithStoredSecret: h.open,
  isCurrentMasterPassword: async (password: string) => password === "pw",
}));
vi.mock("@/services/appLock", () => ({
  systemAuthAvailable: async () => true,
  systemAuthVerify: h.verify,
}));
vi.mock("@/services/savedAccounts", () => ({ forgetSavedPlainPasswords: h.forgetSaved }));
vi.mock("@/stores/securityStore", () => ({
  useSecurityStore: { getState: () => ({ systemAuthUnlock: true }) },
}));

import { WINDOWS_TPM_KEY, removePlainPasswordsForTpmPolicy } from "./policy/tpmPolicy";
import { enableBinding, rebindAfterPassword, unlockWithSystemAuth, verifyForLockScreen } from "./vaultBinding";
import { keepsPlainPassword, readPlainSecret, rememberPassword, storePassword } from "./vaultSecret";
import { startRememberingMasterPassword } from "./masterPasswordMemory";

beforeEach(() => {
  resetPolicy();
  h.store = { mode: "server" };
  h.protection = "hardware";
  h.platform = "windows";
  h.verify.mockClear();
  h.open.mockClear();
  h.forgetSaved.mockReset().mockResolvedValue(undefined);
  h.invoke.mockReset().mockImplementation(async (cmd: string, args: Record<string, unknown> = {}) => {
    if (cmd === "vault_secret_seal_available") return true;
    if (cmd === "keychain_get") return h.store[args.key as string] ?? null;
    if (cmd === "vault_secret_forget_plain") {
      delete h.store.master_password;
      return;
    }
    if (args.requireTpm && cmd === "vault_secret_bind" && h.protection !== "hardware") return "unavailable";
    if (args.requireTpm && cmd === "vault_secret_get" && h.protection !== "hardware") {
      return { outcome: "unavailable", value: null };
    }
    return routeVaultSecret(h.store, cmd, args).value;
  });
  withTeamPolicy({ [WINDOWS_TPM_KEY]: true });
});
afterEach(resetPolicy);

test.each(["software", "unknown", null] as const)("strict binding refuses %s TPM attestation", async (protection) => {
  h.protection = protection;
  h.store.master_password = "pw";
  expect(await enableBinding("pw", "reason")).toBe("unavailable");
  expect(h.store.master_password).toBeUndefined();
  expect(h.store.master_password_sealed).toBeUndefined();
  expect(h.invoke).toHaveBeenCalledWith("vault_secret_bind", { value: "pw", reason: "reason", requireTpm: true });
  expect(h.verify).not.toHaveBeenCalled();
});

test.each(["software", "unknown", null] as const)("strict unlock refuses %s but preserves the blob", async (protection) => {
  h.protection = protection;
  h.store.master_password_sealed = "S:pw";
  expect(await unlockWithSystemAuth("reason")).toBe("unavailable");
  expect(await verifyForLockScreen("reason")).toBe("unavailable");
  expect(h.open).not.toHaveBeenCalled();
  expect(h.verify).not.toHaveBeenCalled();
  expect(h.store.master_password_sealed).toBe("S:pw");
});

test("strict binding with hardware works after manual password and does not store plain", async () => {
  await rebindAfterPassword("pw", "reason");
  expect(h.store.master_password_sealed).toBe("S:pw");
  expect(await unlockWithSystemAuth("reason")).toBe("ok");
  expect(await verifyForLockScreen("reason")).toBe("ok");
  expect(h.invoke).toHaveBeenCalledWith("vault_secret_get", { reason: "reason", requireTpm: true });
  expect(h.store.master_password).toBeUndefined();
  expect(h.verify).not.toHaveBeenCalled();
});

test("strict policy stops plain autologin and new password writes even with remembering on", async () => {
  h.store.master_password = "pw";
  expect(await readPlainSecret()).toBeNull();
  expect(await unlockWithSystemAuth("reason")).toBe("unavailable");
  expect(h.open).not.toHaveBeenCalled();
  expect(h.verify).not.toHaveBeenCalled();
  expect(await keepsPlainPassword()).toBe(false);
  expect(await startRememberingMasterPassword("pw")).toBe(false);
  await rememberPassword("pw");
  await storePassword("pw");
  expect(h.store.master_password).toBeUndefined();
  expect(h.invoke).not.toHaveBeenCalledWith("vault_secret_import", expect.objectContaining({ kind: "plain" }));
  expect(h.invoke).not.toHaveBeenCalledWith("vault_secret_set", expect.anything());
});

test("strict cleanup failure refuses Hello instead of accepting a binding", async () => {
  h.forgetSaved.mockRejectedValue(new Error("keychain error"));
  expect(await enableBinding("pw", "reason")).toBe("failed");
  expect(h.store.master_password_sealed).toBeUndefined();
  h.store.master_password_sealed = "S:pw";
  expect(await unlockWithSystemAuth("reason")).toBe("failed");
  expect(h.open).not.toHaveBeenCalled();
  expect(h.verify).not.toHaveBeenCalled();
});

test("strict cleanup leaves the only device key of a no-password local vault intact", async () => {
  h.store = { mode: "local-nopassword", master_password: "device-key" };
  await removePlainPasswordsForTpmPolicy();
  expect(await readPlainSecret()).toBe("device-key");
  expect(h.store.master_password).toBe("device-key");
});

test("the Windows policy does not modify Android binding", async () => {
  h.platform = "android";
  expect(await enableBinding("pw", "reason")).toBe("ok");
  expect(h.invoke).toHaveBeenCalledWith("vault_secret_bind", { value: "pw", reason: "reason" });
  expect(await keepsPlainPassword()).toBe(true);
});
