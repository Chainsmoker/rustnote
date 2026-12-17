import { IconButton, Kbd } from "@workspace-app/ui";
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  Menu,
  Moon,
  PanelLeft,
  Search,
  Sun,
} from "lucide-react";
import { Fragment } from "react";
import { Link, useLocation, useMatches, useNavigate } from "react-router";
import { useTheme } from "../theme/ThemeProvider";
import { modKeyLabel } from "./useGlobalShortcut";
import "./TopBar.css";

export interface RouteHandle {
  crumb?: string;
}

function useBreadcrumbs() {
  const matches = useMatches();
  return matches
    .filter((match) => typeof (match.handle as RouteHandle | undefined)?.crumb === "string")
    .map((match) => ({
      id: match.id,
      path: match.pathname,
      label: (match.handle as Required<RouteHandle>).crumb,
    }));
}

export interface TopBarProps {
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onOpenMobileNav: () => void;
  onOpenPalette: () => void;
}

export function TopBar({
  sidebarOpen,
  onToggleSidebar,
  onOpenMobileNav,
  onOpenPalette,
}: TopBarProps) {
  const navigate = useNavigate();
  useLocation(); // re-render on navigation so history availability stays fresh
  const crumbs = useBreadcrumbs();
  const { resolved, setPreference } = useTheme();
  // React Router stores the history index; 0 means there is no in-app entry to return to.
  const historyIndex = (window.history.state as { idx?: number } | null)?.idx ?? 0;

  return (
    <header className="workspace-topbar">
      <div className="flex shrink-0 items-center gap-[6px]">
        <IconButton
          label="Open navigation"
          className="size-[30px] md:hidden"
          onClick={onOpenMobileNav}
        >
          <Menu className="size-[17px]" strokeWidth={1.75} />
        </IconButton>
        <IconButton
          label="Go back"
          className="size-[30px]"
          disabled={historyIndex === 0}
          onClick={() => void navigate(-1)}
        >
          <ArrowLeft className="size-[17px]" strokeWidth={1.75} />
        </IconButton>
        <IconButton
          label="Go forward"
          className="size-[30px] max-sm:hidden"
          onClick={() => void navigate(1)}
        >
          <ArrowRight className="size-[17px]" strokeWidth={1.75} />
        </IconButton>
      </div>

      <button
        type="button"
        onClick={onOpenPalette}
        aria-haspopup="dialog"
        aria-keyshortcuts="Control+K Meta+K"
        className="topbar-search"
      >
        <Search aria-hidden className="size-[16px] shrink-0" strokeWidth={1.75} />
        <span className="truncate">Search or jump to…</span>
        <Kbd aria-hidden className="topbar-search-shortcut">
          {modKeyLabel} K
        </Kbd>
      </button>

      <nav aria-label="Breadcrumb" className="hidden min-w-0 lg:block">
        <ol className="flex items-center gap-1 text-[13px] text-muted">
          {crumbs.map((crumb, index) => {
            const last = index === crumbs.length - 1;
            return (
              <Fragment key={crumb.id}>
                {index > 0 && <ChevronRight aria-hidden className="size-3.5 shrink-0" />}
                <li className="truncate">
                  {last ? (
                    <span aria-current="page" className="text-fg">
                      {crumb.label}
                    </span>
                  ) : (
                    <Link to={crumb.path} className="hover:text-fg">
                      {crumb.label}
                    </Link>
                  )}
                </li>
              </Fragment>
            );
          })}
        </ol>
      </nav>

      <div className="ml-auto flex shrink-0 items-center gap-1">
        <IconButton
          label={resolved === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          onClick={() => setPreference(resolved === "dark" ? "light" : "dark")}
        >
          {resolved === "dark" ? (
            <Sun className="size-4" strokeWidth={1.75} />
          ) : (
            <Moon className="size-4" strokeWidth={1.75} />
          )}
        </IconButton>
        <IconButton
          label={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
          aria-pressed={sidebarOpen}
          className="max-md:hidden"
          onClick={onToggleSidebar}
        >
          <PanelLeft className="size-4" strokeWidth={1.75} />
        </IconButton>
      </div>
    </header>
  );
}
