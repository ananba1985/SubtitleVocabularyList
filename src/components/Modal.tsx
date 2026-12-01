import { useLayoutEffect, useRef, type ReactNode } from "react";

export function Modal({
  label,
  busy,
  onClose,
  children,
}: {
  label: string;
  busy: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.querySelector("[data-modal-autofocus]")?.setAttribute("autofocus", "");
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      className="modal native-modal"
      aria-label={label}
      ref={ref}
      onKeyDown={(event) => {
        if (event.key !== "Tab" || event.ctrlKey || event.altKey || event.metaKey) return;
        const stops = Array.from(
          event.currentTarget.querySelectorAll<HTMLElement>(
            "button, input, select, textarea, a[href], summary, [tabindex]",
          ),
        ).filter((element) =>
          element.tabIndex >= 0 && !element.matches(":disabled") && element.getClientRects().length > 0,
        );
        // WebView can hand focus to the host chrome past a modal's tab boundary.
        const boundary = event.shiftKey ? stops[0] : stops.at(-1);
        if (!boundary || event.target === boundary || event.target === event.currentTarget) {
          event.preventDefault();
          (event.shiftKey ? stops.at(-1) : stops[0])?.focus();
        }
      }}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      {children}
    </dialog>
  );
}
