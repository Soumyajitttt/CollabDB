import { CheckCircleIcon, ExclamationCircleIcon, SignalSlashIcon } from "@heroicons/react/24/outline";

const ICONS = { ok: CheckCircleIcon, offline: SignalSlashIcon, error: ExclamationCircleIcon };

/** A message card for the home pages: success, offline or error. */
export function Notice({ tone, title, children, action }: {
  tone: keyof typeof ICONS;
  title: string;
  children?: React.ReactNode;
  action?: React.ReactNode;
}) {
  const Icon = ICONS[tone];
  return (
    <div className={`notice ${tone}`} role={tone === "error" ? "alert" : "status"}>
      <span className="notice-icon"><Icon aria-hidden /></span>
      <div className="notice-text">
        <strong>{title}</strong>
        {children && <span>{children}</span>}
      </div>
      {action}
    </div>
  );
}
