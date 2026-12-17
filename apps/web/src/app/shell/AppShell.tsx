import { IconButton } from "@workspace-app/ui";
import { X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Outlet, useLocation } from "react-router";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { usePersistentBoolean } from "../../hooks/usePersistentBoolean";
import { CommandPalette } from "./CommandPalette";
import { DesktopSidebar } from "./DesktopSidebar";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";
import { useModShortcut } from "./useGlobalShortcut";

/** Mobile navigation drawer built on a native modal <dialog> (focus trap, Esc). */
function MobileNav({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    // Backdrop click is a pointer convenience; Esc (native dialog cancel) and the
    // close button are the keyboard equivalents.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
    <dialog
      ref={ref}
      aria-label="Navigation"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
      className="fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-[min(280px,85vw)] bg-sidebar p-0 text-fg shadow-float"
    >
      <div className="relative h-full">
        <IconButton
          label="Close navigation"
          className="absolute top-[24px] right-[12px] z-10"
          onClick={onClose}
        >
          <X className="size-4" strokeWidth={1.75} />
        </IconButton>
        <Sidebar onNavigate={onClose} />
      </div>
    </dialog>
  );
}

export function AppShell() {
  const [sidebarOpen, setSidebarOpen] = usePersistentBoolean("workspace.sidebar.open", true);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const location = useLocation();
  const mainRef = useRef<HTMLElement>(null);

  const toggleSidebar = useCallback(() => {
    if (isDesktop) setSidebarOpen((open) => !open);
    else setMobileNavOpen((open) => !open);
  }, [isDesktop, setSidebarOpen]);
  const togglePalette = useCallback(() => setPaletteOpen((open) => !open), []);
  const closePalette = useCallback(() => setPaletteOpen(false), []);
  useModShortcut("k", togglePalette);

  // Move focus to the main region after in-app navigation for screen readers,
  // unless the incoming route already focused a control inside main.
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    const main = mainRef.current;
    if (!main || main.contains(document.activeElement)) return;
    main.focus({ preventScroll: true });
  }, [location.pathname]);

  return (
    <div className="flex h-dvh overflow-hidden bg-bg text-fg">
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-primary px-3 py-2 text-on-primary focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>

      <DesktopSidebar open={sidebarOpen} />
      {/* The drawer only exists below the desktop breakpoint; closing it resets state. */}
      <MobileNav open={mobileNavOpen && !isDesktop} onClose={() => setMobileNavOpen(false)} />

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          sidebarOpen={sidebarOpen}
          onToggleSidebar={toggleSidebar}
          onOpenMobileNav={() => setMobileNavOpen(true)}
          onOpenPalette={() => setPaletteOpen(true)}
        />
        <main
          id="main"
          ref={mainRef}
          tabIndex={-1}
          className="min-h-0 flex-1 overflow-y-auto outline-none"
        >
          <Outlet />
        </main>
      </div>

      <CommandPalette open={paletteOpen} onClose={closePalette} onToggleSidebar={toggleSidebar} />
    </div>
  );
}
