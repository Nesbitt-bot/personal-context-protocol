'use client';

import Link from 'next/link';
import { ExternalLink, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { TaskDetailView } from './task-detail-view';

/** In-place task detail drawer used by the sprint board. */
export function TaskDetailDrawer({ id, onClose, onDeleted }: { id: string; onClose: () => void; onDeleted?: () => void }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setOpen(true));
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') close();
    }
    document.addEventListener('keydown', escape);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener('keydown', escape);
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  function close() {
    setOpen(false);
    window.setTimeout(onClose, 180);
  }

  return (
    <>
      <button
        aria-label="Close task detail"
        className={`fixed inset-0 z-40 bg-slate-950/30 transition-opacity duration-200 ${open ? 'opacity-100' : 'opacity-0'}`}
        onClick={close}
        type="button"
      />
      <aside
        aria-label="Task detail panel"
        aria-modal="false"
        className={`fixed inset-y-0 right-0 z-50 flex w-full max-w-2xl flex-col border-l border-slate-200 bg-slate-50 shadow-2xl transition-transform duration-200 ease-out dark:border-slate-800 dark:bg-slate-950 ${open ? 'translate-x-0' : 'translate-x-full'}`}
        role="dialog"
      >
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
          <Link
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-2.5 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            href={`/tasks/${encodeURIComponent(id)}`}
          >
            <ExternalLink size={14} /> View task detail
          </Link>
          <button
            aria-label="Close task detail"
            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
            onClick={close}
            type="button"
          >
            <X size={18} />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6">
          <TaskDetailView id={id} hideNavigation onDeleted={onDeleted} />
        </div>
      </aside>
    </>
  );
}
