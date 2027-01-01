import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertDialog, Button, Input, Select, Switch, useSDK, useToast, type PluginRequest } from "./index";

export function Workbench({ children }: { children: ReactNode }) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } }),
  );
  useEffect(() => () => client.clear(), [client]);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
export function useRead<T>(path: string, period?: number) {
  const sdk = useSDK();
  return useQuery({
    queryKey: [path],
    enabled: !!path,
    queryFn: () => sdk.apiFetch<T>(path),
    refetchInterval: period || false,
  });
}
export type Labels = Record<string, readonly string[]>;
export type Translate = (key: string, en?: string) => string;
export function useText(labels: Labels = {}): Translate {
  const sdk = useSDK();
  const [locale, set] = useState(sdk.locale);
  useEffect(() => sdk.onLocaleChange(set), [sdk]);
  return useCallback(
    (key: string, en?: string) =>
      locale === "en" ? (en ?? labels[key]?.[1] ?? key) : (labels[key]?.[0] ?? key),
    [locale, labels],
  );
}
export function useActions(t: Translate) {
  const sdk = useSDK(),
    toast = useToast(),
    client = useQueryClient();
  const [dialog, setDialog] = useState<{
    title: string;
    description: string;
    accept: () => void;
    danger: boolean;
  }>();
  const [busy, setBusy] = useState(false),
    lock = useRef(false);
  function ask(title: string, description: string, accept: () => void, danger = true) {
    setDialog({ title, description, accept, danger });
  }
  async function run(action: () => Promise<unknown>, message?: string) {
    if (lock.current || sdk.signal.aborted) return;
    lock.current = true;
    setBusy(true);
    try {
      await action();
      if (message) toast(message, { tone: "success" });
    } catch (e) {
      toast(t(e instanceof Error ? e.message : String(e)), { tone: "error" });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function write(
    path: string,
    method: PluginRequest["method"],
    body?: PluginRequest["body"],
    message?: string,
    after?: () => void,
  ) {
    return run(async () => {
      await sdk.apiFetch(path, { method, body });
      if (!sdk.signal.aborted) {
        after?.();
        await client.invalidateQueries();
      }
    }, message);
  }
  return {
    ask,
    run,
    write,
    busy,
    client,
    confirmation: dialog && <AlertDialog {...dialog} close={() => setDialog(undefined)} />,
  };
}
export function Failure({ error, retry }: { error: Error | null; retry?: () => void }) {
  const t = useText();
  return (
    error && (
      <div className="lm-banner is-error" role="alert">
        {error.message} {retry && <Button onClick={retry}>{t("重试", "Retry")}</Button>}
      </div>
    )
  );
}
export function Choice({
  label,
  value,
  change,
  options,
  name,
}: {
  label: string;
  value: string;
  change: (v: string) => void;
  options: [string, string][];
  name?: string;
}) {
  // Radix reserves an empty string for clearing the selection.
  return (
    <>
      <Select
        label={label}
        options={options.map(([v, s]) => ["v:" + v, s])}
        value={"v:" + value}
        change={(v) => change(v.slice(2))}
      />
      {name && <input type="hidden" name={name} value={value} />}
    </>
  );
}
export function Toggle({
  label,
  checked,
  change,
  disabled,
}: {
  label: string;
  checked: boolean;
  change: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="lm-actions">
      <Switch aria-label={label} checked={checked} onCheckedChange={change} disabled={disabled} />
      {label}
    </label>
  );
}
export function Field({ label, ...props }: { label: string } & React.ComponentProps<typeof Input>) {
  return (
    <label className="lm-field">
      {label}
      <Input {...props} />
    </label>
  );
}
export function values(form: HTMLFormElement) {
  return Object.fromEntries(new FormData(form)) as Record<string, string>;
}
export function split(text: string, separator = /,/) {
  return text
    .split(separator)
    .map((s) => s.trim())
    .filter(Boolean);
}
export function Navigation({
  tabs,
  value,
  change,
  t,
}: {
  tabs: string[];
  value: string;
  change: (s: string) => void;
  t: Translate;
}) {
  return (
    <nav className="lm-tabs">
      {tabs.map((key) => (
        <button
          key={key}
          className="lm-tab"
          type="button"
          aria-pressed={value === key}
          onClick={() => change(key)}
        >
          {t(key)}
        </button>
      ))}
    </nav>
  );
}

import { Dialog } from "radix-ui";
import { DialogPortal } from "./index";
import { X } from "lucide-react";
export function Modal({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const t = useText();
  return (
    <Dialog.Root
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <DialogPortal>
        <Dialog.Overlay className="ui-overlay" />
        <Dialog.Content
          className="ui-dialog"
          aria-describedby={undefined}
          style={{ width: "min(640px,92vw)", maxHeight: "84dvh", overflow: "auto", overflowWrap: "anywhere" }}
          onPointerDownOutside={(e) => e.preventDefault()}
        >
          <div className="lm-card-head">
            <Dialog.Title>{title}</Dialog.Title>
            <Button variant="ghost" aria-label={t("关闭", "Close")} onClick={close}>
              <X />
            </Button>
          </div>
          {children}
        </Dialog.Content>
      </DialogPortal>
    </Dialog.Root>
  );
}
