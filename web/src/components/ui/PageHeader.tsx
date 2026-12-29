/** The top of an account page: title, one line of what it shows, optional links and actions on the right. */
import type { ReactNode } from "react";

export function PageHeader({ title, subtitle, children, actions, testId }: { title: string; subtitle?: ReactNode; children?: ReactNode; actions?: ReactNode; testId?: string }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3" data-testid={testId}>
      <div className="min-w-0 flex-1 basis-[28rem]">
        <h1 className="text-2xl font-semibold">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
        {children && <div className="mt-1 text-xs text-muted">{children}</div>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
