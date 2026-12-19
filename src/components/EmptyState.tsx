import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
}

export function EmptyState({ icon: Icon, title, description, action }: EmptyStateProps) {
  return (
    <div className="panel-card rounded-2xl px-6 py-12 text-center">
      <div className="w-12 h-12 rounded-2xl bg-[#0057B8]/8 dark:bg-[#2B8CFF]/12 text-[#0057B8] dark:text-[#2B8CFF] flex items-center justify-center mx-auto mb-4">
        <Icon className="w-6 h-6" />
      </div>
      <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
      <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5 max-w-md mx-auto leading-relaxed">
        {description}
      </p>
      {action && (
        <div className="mt-5 flex items-center justify-center gap-2.5 flex-wrap">{action}</div>
      )}
    </div>
  );
}
