"use client";

import { useEffect, useId, useRef } from "react";

type ConfirmationDialogProps = {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
};

export function ConfirmationDialog({ open, title, description, confirmLabel, destructive = false, onCancel, onConfirm }: ConfirmationDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.showModal();
    cancelRef.current?.focus();
    return () => {
      if (dialog.open) dialog.close();
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [open]);

  return (
    <dialog aria-describedby={descriptionId} aria-labelledby={titleId} className="confirmation-dialog" onCancel={(event) => { event.preventDefault(); onCancel(); }} ref={dialogRef}>
      <h2 id={titleId}>{title}</h2>
      <p id={descriptionId}>{description}</p>
      <div className="confirmation-dialog-actions">
        <button className="confirmation-dialog-cancel" onClick={onCancel} ref={cancelRef} type="button">Abbrechen</button>
        <button className="confirmation-dialog-confirm" data-destructive={destructive || undefined} onClick={onConfirm} type="button">{confirmLabel}</button>
      </div>
    </dialog>
  );
}