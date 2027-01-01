// Adapted from shadcn/ui new-york-v4. See LICENSE.md.
import type { ComponentProps, ReactNode } from "react";
import {
  Slot,
  Select as S,
  DropdownMenu as D,
  Switch as Sw,
  ToggleGroup as T,
  ScrollArea as A,
  AlertDialog as Alert,
  Dialog,
  Popover,
  Tooltip,
} from "radix-ui";
import { Check, ChevronDown, Ellipsis, Loader2, type LucideIcon } from "lucide-react";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { cva, type VariantProps } from "class-variance-authority";
import { usePortalContainer } from "./runtime";
export { Tabs, Collapsible } from "radix-ui";
export * from "./runtime";
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
const buttonVariants = cva("lm-btn inline-flex items-center justify-center gap-1.5", {
  variants: {
    variant: { default: "", primary: "lm-btn-primary", destructive: "lm-btn-destructive", ghost: "ui-ghost" },
  },
  defaultVariants: { variant: "default" },
});
export function Button({
  className,
  variant,
  asChild = false,
  busy,
  children,
  ...props
}: ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean; busy?: boolean }) {
  const Comp = asChild ? Slot.Root : "button";
  return (
    <Comp
      data-slot="button"
      type={asChild ? undefined : "button"}
      className={cn(buttonVariants({ variant, className }))}
      {...props}
      disabled={busy || props.disabled}
      aria-busy={busy || undefined}
    >
      {busy ? (
        <>
          <Loader2 className="ui-spin" />
          {children}
        </>
      ) : (
        children
      )}
    </Comp>
  );
}
export function Card({ className, ...props }: ComponentProps<"section">) {
  return (
    <section data-slot="card" className={cn("lm-card bg-card text-card-foreground", className)} {...props} />
  );
}
const badges = cva("ui-badge inline-flex items-center gap-1.5", {
  variants: { tone: { neutral: "", ok: "ok", warn: "warn", danger: "danger", brand: "ui-brand" } },
});
export function Badge({ className, tone, ...props }: ComponentProps<"span"> & VariantProps<typeof badges>) {
  return <span data-slot="badge" className={cn(badges({ tone, className }))} {...props} />;
}
export function Input({ className, type, ...props }: ComponentProps<"input">) {
  return <input type={type} data-slot="input" className={cn("lm-input min-w-0", className)} {...props} />;
}
export function Skeleton({ className, ...props }: ComponentProps<"div">) {
  return (
    <div data-slot="skeleton" aria-hidden className={cn("lm-skeleton bg-muted", className)} {...props} />
  );
}
export function ToggleGroup({
  value,
  change,
  labels,
  label,
}: {
  value: number;
  change: (v: number) => void;
  labels: string[];
  label: string;
}) {
  return (
    <T.Root
      type="single"
      value={String(value)}
      onValueChange={(v) => v && change(+v)}
      aria-label={label}
      className="lm-segmented"
    >
      {labels.map((s, i) => (
        <T.Item key={i} value={String(i)}>
          {s}
        </T.Item>
      ))}
    </T.Root>
  );
}
export function Select({
  value,
  options,
  change,
  label,
  name,
}: {
  value: string;
  options: [string, string][];
  change: (v: string) => void;
  label: string;
  name?: string;
}) {
  const portal = usePortalContainer();
  return (
    <S.Root value={value} name={name} onValueChange={change}>
      <S.Trigger aria-label={label} className="lm-select ui-select">
        <S.Value />
        <S.Icon asChild>
          <ChevronDown />
        </S.Icon>
      </S.Trigger>
      <S.Portal container={portal}>
        <S.Content
          position="popper"
          sideOffset={6}
          collisionPadding={8}
          className="ui-popup animate-in fade-in"
        >
          <S.Viewport>
            {options.map(([key, text]) => (
              <S.Item key={key} value={key} className="ui-option">
                <S.ItemText>{text}</S.ItemText>
                <S.ItemIndicator>
                  <Check />
                </S.ItemIndicator>
              </S.Item>
            ))}
          </S.Viewport>
        </S.Content>
      </S.Portal>
    </S.Root>
  );
}
export function Switch(props: ComponentProps<typeof Sw.Root>) {
  return (
    <Sw.Root data-slot="switch" className="ui-switch" {...props}>
      <Sw.Thumb />
    </Sw.Root>
  );
}
export function DropdownMenu({
  items,
}: {
  items: { label: string; action: () => void; danger?: boolean; icon: ReactNode }[];
}) {
  const portal = usePortalContainer();
  return (
    <D.Root>
      <D.Trigger asChild>
        <Button variant="ghost" aria-label="更多操作">
          <Ellipsis size={19} />
        </Button>
      </D.Trigger>
      <D.Portal container={portal}>
        <D.Content align="end" collisionPadding={8} sideOffset={6} className="ui-popup animate-in fade-in">
          {items.map((i) => (
            <D.Item
              key={i.label}
              onSelect={i.action}
              className={cn("ui-option", i.danger && "text-destructive")}
            >
              {i.icon}
              {i.label}
            </D.Item>
          ))}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
export function AlertDialog({
  title,
  description,
  danger,
  accept,
  close,
}: {
  title: string;
  description: string;
  danger?: boolean;
  accept: () => void;
  close: () => void;
}) {
  const portal = usePortalContainer();
  return (
    <Alert.Root
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <Alert.Portal container={portal}>
        <Alert.Overlay className="ui-overlay" />
        <Alert.Content className="ui-dialog animate-in fade-in">
          <Alert.Title>{title}</Alert.Title>
          <Alert.Description>{description}</Alert.Description>
          <div className="flex justify-end gap-2">
            <Alert.Cancel asChild>
              <Button>取消</Button>
            </Alert.Cancel>
            <Alert.Action asChild>
              <Button variant={danger ? "destructive" : "primary"} onClick={accept}>
                确认
              </Button>
            </Alert.Action>
          </div>
        </Alert.Content>
      </Alert.Portal>
    </Alert.Root>
  );
}
export function ScrollArea({ children }: { children: ReactNode }) {
  return (
    <A.Root className="min-w-0 overflow-hidden">
      <A.Viewport className="w-full">{children}</A.Viewport>
      <A.Scrollbar orientation="horizontal" className="ui-scroll">
        <A.Thumb className="bg-muted-foreground ui-thumb" />
      </A.Scrollbar>
    </A.Root>
  );
}
export function DialogPortal({ children }: { children: ReactNode }) {
  return <Dialog.Portal container={usePortalContainer()}>{children}</Dialog.Portal>;
}
export function PopoverPortal({ children }: { children: ReactNode }) {
  return <Popover.Portal container={usePortalContainer()}>{children}</Popover.Portal>;
}
export function TooltipPortal({ children }: { children: ReactNode }) {
  return <Tooltip.Portal container={usePortalContainer()}>{children}</Tooltip.Portal>;
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <div data-slot="empty" className="ui-empty flex flex-col items-center gap-2">
      <Icon size={28} aria-hidden />
      <strong>{title}</strong>
      {description && <p>{description}</p>}
      {children}
    </div>
  );
}
