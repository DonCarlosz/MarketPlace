import React from 'react';
import { Check, CheckCheck, Clock, AlertCircle } from 'lucide-react';

/**
 * WhatsApp-style compact delivery & read receipt indicator:
 * - sending: subtle clock
 * - failed: rose alert icon
 * - sent: single slate check
 * - delivered: double slate checks
 * - read: double sky-blue checks (high contrast on light orange & white bubbles)
 */
export default function MessageTicks({ status, className = '' }) {
  if (!status) return null;

  if (status === 'sending') {
    return (
      <Clock
        className={`w-3 h-3 text-slate-400 shrink-0 ${className}`}
        aria-label="Sending"
      />
    );
  }

  if (status === 'failed') {
    return (
      <AlertCircle
        className={`w-3 h-3 text-rose-500 shrink-0 ${className}`}
        aria-label="Failed to send"
      />
    );
  }

  if (status === 'read') {
    return (
      <CheckCheck
        className={`w-3.5 h-3.5 text-sky-500 shrink-0 ${className}`}
        aria-label="Read"
      />
    );
  }

  if (status === 'delivered') {
    return (
      <CheckCheck
        className={`w-3.5 h-3.5 text-slate-400 shrink-0 ${className}`}
        aria-label="Delivered"
      />
    );
  }

  return (
    <Check
      className={`w-3 h-3 text-slate-400 shrink-0 ${className}`}
      aria-label="Sent"
    />
  );
}
