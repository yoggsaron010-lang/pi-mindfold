import { Box, Container, MouseRegion } from "@earendil-works/pi-tui";

/** Native containers route mouse events even when all their children are static.
 * Only explicit mouse regions, custom handlers or interactive descendants need
 * to stay visible while a tool is pending. Never dispatch a probe click. */
export function hasInteractiveControl(component, seen = new Set()) {
  if (!component || seen.has(component)) return false;
  seen.add(component);
  if (component instanceof MouseRegion && typeof component.onMouse === "function") return true;
  const handler = component.handleMouse;
  if (typeof handler === "function" && handler !== Container.prototype.handleMouse && handler !== Box.prototype.handleMouse) return true;
  return (component.children ?? []).some((child) => hasInteractiveControl(child, seen));
}
