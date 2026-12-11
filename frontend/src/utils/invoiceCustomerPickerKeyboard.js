export function getInvoiceCustomerPickerKeyboardAction({
  key,
  open = false,
  activeIndex = -1,
  optionCount = 0,
  createOpen = false
} = {}) {
  const count = Math.max(0, Math.floor(Number(optionCount) || 0));
  const current = Number.isInteger(activeIndex) ? activeIndex : -1;

  if (key === "Escape") {
    if (createOpen) return { type: "close-create" };
    if (open) return { type: "close-list" };
    return null;
  }

  if (createOpen) return null;

  if (key === "ArrowDown") {
    if (!open) return { type: "open", activeIndex: count ? 0 : -1 };
    if (!count) return { type: "move", activeIndex: -1 };
    return { type: "move", activeIndex: current < 0 ? 0 : Math.min(current + 1, count - 1) };
  }

  if (key === "ArrowUp") {
    if (!open) return { type: "open", activeIndex: count ? count - 1 : -1 };
    if (!count) return { type: "move", activeIndex: -1 };
    return { type: "move", activeIndex: current < 0 ? count - 1 : Math.max(current - 1, 0) };
  }

  if (key === "Enter" && open && current >= 0 && current < count) {
    return { type: "select", index: current };
  }

  return null;
}
