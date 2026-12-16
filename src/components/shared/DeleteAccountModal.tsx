import { useEffect, useState } from "react";
import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";
import { ConfirmModal } from "./ConfirmModal";
import { Modal, ModalCard } from "./Modal";
import { deleteAccount, getCurrentUserEmail, requestAccountActionCode, suspendAccount } from "@/services/account";
import { appToast } from "@/services/appToast";
import { useServerBillingEnabled, useServerCapability, useServerEmailDelivery } from "@/services/serverCapabilities";
import { useSubscriptionStore } from "@/stores/subscriptionStore";
import { deleteConfirmationTarget, isDeleteConfirmed, subscriptionRenews } from "@/utils/deleteAccount";

interface Props {
  action?: "delete" | "suspend";
  onCancel: () => void;
  /** Runs once the account is gone and this device is signed out (desktop reloads, mobile pops). */
  onDeleted: () => void;
}

/**
 * Permanently deletes the signed-in cloud account (DELETE /v1/auth/account),
 * then signs this device out through the regular logout path. Offered in every
 * build: store policy requires in-app account deletion.
 */
export function DeleteAccountModal({ action = "delete", onCancel, onDeleted }: Props) {
  const { t } = useTranslation();
  // `undefined` while the keychain answers, so the field never asks for the wrong thing.
  const [email, setEmail] = useState<string | null | undefined>(undefined);
  const [input, setInput] = useState("");
  const [password, setPassword] = useState("");
  const [challengeId, setChallengeId] = useState("");
  const [emailCode, setEmailCode] = useState("");
  const lifecycle = useServerCapability("accountLifecycle");
  const emailDelivery = useServerEmailDelivery();
  const suspending = action === "suspend";
  const codeRequired = suspending || (lifecycle && emailDelivery);
  const [busy, setBusy] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const [error, setError] = useState("");
  const billingEnabled = useServerBillingEnabled();
  const status = useSubscriptionStore((s) => s.subscriptionStatus);
  const cancelled = useSubscriptionStore((s) => s.subscriptionCancelled);

  useEffect(() => {
    void getCurrentUserEmail().then(setEmail, () => setEmail(null));
  }, []);

  if (deleted) {
    // Held open until acknowledged: the desktop reload that follows would swallow the toast.
    return (
      <Modal onClose={onDeleted} onEnter={onDeleted}>
        <ModalCard className="p-6 flex flex-col gap-4 min-w-[21.333rem] max-w-[26.667rem]">
          <div className="flex items-center gap-3">
            <Icon icon="lucide:circle-check" width={20} className="shrink-0 text-(--t-status-connected)" />
            <h2 className="text-sm font-semibold text-(--t-text-bright)">{t(suspending ? "shared.accountLifecycle.suspendedTitle" : "shared.deleteAccount.deletedTitle")}</h2>
          </div>
          <p className="text-sm text-(--t-text-secondary)">{t(suspending ? "shared.accountLifecycle.suspended" : "shared.deleteAccount.deleted")}</p>
          <div className="flex justify-end">
            <button data-delete-account-done onClick={onDeleted} className="btn btn-secondary px-4 py-2 rounded-lg text-sm font-medium">
              {t("common.action.close")}
            </button>
          </div>
        </ModalCard>
      </Modal>
    );
  }

  const loaded = email !== undefined;
  const keyword = suspending ? "SUSPEND" : "DELETE";
  const typed = loaded && (codeRequired
    ? input.trim() === keyword || (!suspending && input.trim() === "ELIMINAR") || (!!email && input.trim().toLowerCase() === email.trim().toLowerCase())
    : isDeleteConfirmed(input, email));
  const confirmed = challengeId ? /^\d{6}$/.test(emailCode) : typed && (!codeRequired || !!password);
  const submit = async () => {
    if (!confirmed || busy) return;
    setBusy(true); setError("");
    try {
      if (codeRequired && !challengeId) {
        setChallengeId(await requestAccountActionCode(action, input, password));
        setPassword("");
        return;
      }
      if (suspending) await suspendAccount({ challenge_id: challengeId, email_code: emailCode });
      else await deleteAccount(challengeId ? { challenge_id: challengeId, email_code: emailCode } : undefined);
      appToast("success", t(suspending ? "shared.accountLifecycle.suspended" : "shared.deleteAccount.deleted"));
      setDeleted(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };

  return (
    <ConfirmModal
      title={t(suspending ? "shared.accountLifecycle.suspendTitle" : "shared.deleteAccount.title")}
      message={t(suspending ? "shared.accountLifecycle.suspendMessage" : "shared.deleteAccount.message")}
      confirmLabel={t(codeRequired && !challengeId ? "shared.accountLifecycle.sendCode" : suspending ? "shared.accountLifecycle.suspend" : "shared.deleteAccount.confirm")}
      tone={suspending ? "warning" : "danger"}
      busy={busy}
      disabled={!confirmed}
      busyLabel={busy ? t("shared.accountLifecycle.working") : undefined}
      onConfirm={() => void submit()}
      onCancel={busy ? () => {} : onCancel}
    >
      <p className="text-sm text-(--t-text-secondary)">{t(suspending ? "shared.accountLifecycle.localNote" : "shared.deleteAccount.deviceNote")}</p>
      {!suspending && subscriptionRenews({ billingEnabled, status, cancelled }) && (
        <p data-delete-account-subscription-note className="text-sm text-(--t-text-secondary)">{t("shared.deleteAccount.subscriptionNote")}</p>
      )}
      {loaded && !challengeId && (
        <label className="flex flex-col gap-1.5 text-sm text-(--t-text-secondary)">
          <span>{codeRequired ? t("shared.accountLifecycle.typeToConfirm", { keyword }) : t("shared.deleteAccount.typeToConfirm", { target: deleteConfirmationTarget(email) })}</span>
          <input
            data-delete-account-confirm-input
            autoFocus
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={busy}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            className="form-input w-full px-3 py-2 rounded-lg text-sm outline-hidden bg-(--t-bg-input) border border-(--t-border) text-(--t-text-primary)"
          />
        </label>
      )}
      {codeRequired && !challengeId && <label className="flex flex-col gap-1.5 text-sm text-(--t-text-secondary)">
        {t("shared.accountLifecycle.masterPassword")}
        <input type="password" value={password} autoComplete="current-password" onChange={(e) => setPassword(e.target.value)} disabled={busy} className="form-input w-full px-3 py-2 rounded-lg" />
      </label>}
      {challengeId && <>
        <label className="flex flex-col gap-1.5 text-sm text-(--t-text-secondary)">
          {t("shared.accountLifecycle.emailCode")}
          <input value={emailCode} onChange={(e) => setEmailCode(e.target.value)} autoComplete="one-time-code" inputMode="numeric" maxLength={6} disabled={busy} className="form-input w-full px-3 py-2 rounded-lg" />
        </label>
        <button type="button" className="text-xs text-(--t-accent)" disabled={busy} onClick={() => { setChallengeId(""); setEmailCode(""); setError(""); }}>{t("shared.accountLifecycle.resendCode")}</button>
      </>}
      {error && <p className="text-xs text-(--t-status-error)">{error}</p>}
    </ConfirmModal>
  );
}
