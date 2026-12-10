import { createContext, useContext } from 'react';

export const ToastContext = createContext(() => {});

/** Returns `toast({ tone: 'success' | 'error' | 'info', title, description })`. */
export function useToast() {
  return useContext(ToastContext);
}
