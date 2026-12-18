'use client';

import React, { createContext, useContext, useState, useCallback } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Info,
  X,
  Trash2,
} from 'lucide-react';

export type DialogType = 'success' | 'error' | 'warning' | 'danger' | 'info';

export interface ToastItem {
  id: string;
  type: DialogType;
  title: string;
  message?: string;
}

export interface DialogOptions {
  type?: DialogType;
  title: string;
  message: string | React.ReactNode;
  confirmText?: string;
  cancelText?: string;
  isDestructive?: boolean;
  onConfirm?: () => void | Promise<void>;
  onCancel?: () => void;
}

interface FeedbackContextType {
  toast: (type: DialogType, title: string, message?: string) => void;
  confirm: (options: DialogOptions) => void;
  alert: (title: string, message: string | React.ReactNode, type?: DialogType) => void;
}

const FeedbackContext = createContext<FeedbackContextType | null>(null);

export function FeedbackProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [dialog, setDialog] = useState<DialogOptions | null>(null);
  const [dialogLoading, setDialogLoading] = useState(false);

  // Show a floating toast (auto closes after 4s)
  const toast = useCallback((type: DialogType, title: string, message?: string) => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    setToasts((prev) => [...prev, { id, type, title, message }]);

    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Show a confirm dialog
  const confirm = useCallback((options: DialogOptions) => {
    setDialog(options);
  }, []);

  // Show a modal alert (single OK button)
  const alertModal = useCallback(
    (title: string, message: string | React.ReactNode, type: DialogType = 'info') => {
      setDialog({
        title,
        message,
        type,
        confirmText: 'Done',
        cancelText: undefined,
      });
    },
    []
  );

  const handleConfirm = async () => {
    if (!dialog) return;
    if (dialog.onConfirm) {
      try {
        setDialogLoading(true);
        await dialog.onConfirm();
      } finally {
        setDialogLoading(false);
      }
    }
    setDialog(null);
  };

  const handleCancel = () => {
    if (dialog?.onCancel) {
      dialog.onCancel();
    }
    setDialog(null);
  };

  return (
    <FeedbackContext.Provider value={{ toast, confirm, alert: alertModal }}>
      {children}

      {/* --- FLOATING TOAST NOTIFICATIONS (Top-Right) --- */}
      <div className="fixed top-5 right-5 z-[9999] flex flex-col gap-2.5 max-w-sm w-full pointer-events-none">
        {toasts.map((t) => {
          const isSuccess = t.type === 'success';
          const isError = t.type === 'error' || t.type === 'danger';
          const isWarning = t.type === 'warning';

          return (
            <div
              key={t.id}
              className="pointer-events-auto p-3.5 rounded-xl shadow-lg border border-slate-200 flex items-start gap-3 transition-all duration-300 animate-in slide-in-from-top-3 fade-in bg-white"
            >
              <div
                className={`p-1.5 rounded-lg shrink-0 ${
                  isSuccess
                    ? 'bg-emerald-50 text-emerald-700'
                    : isError
                    ? 'bg-rose-50 text-rose-700'
                    : isWarning
                    ? 'bg-amber-50 text-amber-700'
                    : 'bg-slate-100 text-slate-700'
                }`}
              >
                {isSuccess && <CheckCircle2 size={16} />}
                {isError && <AlertCircle size={16} />}
                {isWarning && <AlertTriangle size={16} />}
                {!isSuccess && !isError && !isWarning && <Info size={16} />}
              </div>

              <div className="flex-1 min-w-0 pt-0.5">
                <div className="font-semibold text-xs text-slate-900 leading-snug">{t.title}</div>
                {t.message && (
                  <div className="text-xs text-slate-500 mt-0.5 leading-relaxed break-words">
                    {t.message}
                  </div>
                )}
              </div>

              <button
                onClick={() => removeToast(t.id)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg transition-colors shrink-0"
              >
                <X size={14} />
              </button>
            </div>
          );
        })}
      </div>

      {/* --- PROPER CUSTOM MODAL DIALOG (Replaces window.confirm & alert) --- */}
      {dialog && (
        <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full overflow-hidden border border-slate-200 animate-in zoom-in-95 duration-150">
            <div className="p-5 flex items-start gap-3.5 text-left">
              <div
                className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 mt-0.5 ${
                  dialog.isDestructive || dialog.type === 'danger' || dialog.type === 'error'
                    ? 'bg-rose-50 border-rose-200 text-rose-600'
                    : dialog.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : dialog.type === 'warning'
                    ? 'bg-amber-50 border-amber-200 text-amber-700'
                    : 'bg-slate-100 border-slate-200 text-slate-700'
                }`}
              >
                {dialog.isDestructive || dialog.type === 'danger' || dialog.type === 'error' ? (
                  <Trash2 size={18} />
                ) : dialog.type === 'success' ? (
                  <CheckCircle2 size={18} />
                ) : dialog.type === 'warning' ? (
                  <AlertTriangle size={18} />
                ) : (
                  <Info size={18} />
                )}
              </div>

              <div className="flex-1 min-w-0">
                <h3 className="text-base font-semibold text-slate-900 leading-snug">
                  {dialog.title}
                </h3>

                <div className="mt-1.5 text-xs text-slate-600 leading-relaxed max-h-72 overflow-y-auto">
                  {typeof dialog.message === 'string' ? (
                    <p className="whitespace-pre-line">{dialog.message}</p>
                  ) : (
                    dialog.message
                  )}
                </div>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="px-5 py-3.5 bg-slate-50/80 border-t border-slate-200 flex items-center justify-end gap-2.5">
              {dialog.cancelText !== undefined && (
                <button
                  type="button"
                  onClick={handleCancel}
                  disabled={dialogLoading}
                  className="px-4 py-2 rounded-lg text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 transition-colors"
                >
                  {dialog.cancelText || 'Cancel'}
                </button>
              )}

              <button
                type="button"
                onClick={handleConfirm}
                disabled={dialogLoading}
                className={`px-4 py-2 rounded-lg text-xs font-medium text-white transition-colors disabled:opacity-50 ${
                  dialog.isDestructive || dialog.type === 'danger' || dialog.type === 'error'
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-slate-900 hover:bg-slate-800'
                }`}
              >
                {dialogLoading ? 'Processing...' : dialog.confirmText || 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </FeedbackContext.Provider>
  );
}

export function useFeedback() {
  const context = useContext(FeedbackContext);
  if (!context) {
    throw new Error('useFeedback must be used within a FeedbackProvider');
  }
  return context;
}
