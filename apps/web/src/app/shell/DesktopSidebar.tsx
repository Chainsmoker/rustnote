import {
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { safeLocalStorage } from "../theme/theme";
import { Sidebar } from "./Sidebar";

const minimumWidth = 240;
const maximumWidth = 480;
const minimumContentWidth = 440;
const keyboardStep = 16;
const widthKey = "workspace.sidebar.width";

function clampWidth(width: number, limit = maximumWidth) {
  return Math.min(limit, Math.max(minimumWidth, width));
}

function readWidth() {
  try {
    const stored = Number(safeLocalStorage()?.getItem(widthKey));
    if (Number.isFinite(stored)) return clampWidth(Math.round(stored));
  } catch {
    // A blocked storage preference falls back to the default width.
  }
  return minimumWidth;
}

function subscribeToViewport(onChange: () => void) {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
}

function viewportLimit() {
  return clampWidth(window.innerWidth - minimumContentWidth);
}

export function DesktopSidebar({ open }: { open: boolean }) {
  const [preferredWidth, setPreferredWidth] = useState(readWidth);
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const drag = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null);
  const limit = useSyncExternalStore(subscribeToViewport, viewportLimit, () => maximumWidth);
  const width = clampWidth(dragWidth ?? preferredWidth, limit);

  function rememberWidth(next: number) {
    setPreferredWidth(next);
    try {
      safeLocalStorage()?.setItem(widthKey, String(next));
    } catch {
      // In-memory resizing stays available when storage is blocked.
    }
  }

  function startResize(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: width };
    setDragWidth(width);
  }

  function pointerWidth(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (active?.pointerId !== event.pointerId) return;
    return clampWidth(Math.round(active.startWidth + event.clientX - active.startX), limit);
  }

  function moveResize(event: PointerEvent<HTMLDivElement>) {
    const next = pointerWidth(event);
    if (next !== undefined) setDragWidth(next);
  }

  function cancelResize(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    setDragWidth(null);
  }

  function finishResize(event: PointerEvent<HTMLDivElement>) {
    const next = pointerWidth(event);
    if (next !== undefined && next !== drag.current?.startWidth) rememberWidth(next);
    cancelResize(event);
  }

  function resizeWithKeyboard(event: KeyboardEvent<HTMLDivElement>) {
    const active = drag.current;
    if (active) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.currentTarget.releasePointerCapture(active.pointerId);
        drag.current = null;
        setDragWidth(null);
      }
      return;
    }

    let target: number;
    switch (event.key) {
      case "ArrowLeft":
        target = width - keyboardStep;
        break;
      case "ArrowRight":
        target = width + keyboardStep;
        break;
      case "Home":
        target = minimumWidth;
        break;
      case "End":
        target = limit;
        break;
      default:
        return;
    }
    event.preventDefault();
    const next = clampWidth(target, limit);
    if (next !== width) rememberWidth(next);
  }

  if (!open) return null;

  return (
    <aside id="workspace-sidebar" className="relative hidden shrink-0 md:block" style={{ width }}>
      <Sidebar />
      {/* The focusable separator exposes the sidebar width as an adjustable range. */}
      {/* eslint-disable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */}
      <div
        role="separator"
        aria-label="Resize sidebar"
        aria-controls="workspace-sidebar"
        aria-orientation="vertical"
        aria-valuemin={minimumWidth}
        aria-valuemax={limit}
        aria-valuenow={width}
        aria-valuetext={`${width} pixels`}
        tabIndex={0}
        className="sidebar-resize-handle"
        data-resizing={dragWidth !== null}
        onPointerDown={startResize}
        onPointerMove={moveResize}
        onPointerUp={finishResize}
        onPointerCancel={cancelResize}
        onLostPointerCapture={cancelResize}
        onKeyDown={resizeWithKeyboard}
      />
      {/* eslint-enable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */}
    </aside>
  );
}
