export function isSlashMenuInternalScroll(target: EventTarget | null) {
  return target instanceof Element && target.closest(".bn-suggestion-menu") !== null;
}