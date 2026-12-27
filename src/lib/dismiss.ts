import { useEffect, type RefObject } from "react";

/**
 * Closes a list or menu that hangs below its button: on a press outside of it and on Escape. That
 * Escape goes no further, so what lies behind the menu stays open.
 */
export function useDismiss(ref: RefObject<HTMLElement | null>, open: boolean, close: () => void): void {
  useEffect(() => {
    if (!open) return;
    const press = (e: PointerEvent) => {
      if (e.target instanceof Node && !ref.current?.contains(e.target)) close();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close();
    };
    window.addEventListener("pointerdown", press);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", press);
      window.removeEventListener("keydown", key, true);
    };
  }, [ref, open, close]);
}
