import {
  Archive,
  CalendarDays,
  Clock,
  FileText,
  CheckSquare,
  Folder,
  FolderKanban,
  House,
  Search,
  Settings,
  Star,
  Tag,
  Trash2,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  id: string;
  label: string;
  path: string;
  icon: LucideIcon;
  /** `planned` sections are reachable but clearly marked as not built yet. */
  status: "available" | "planned";
  keywords?: string;
}

/** Section 1: personal focus & quick recall. */
export const focusNav: NavItem[] = [
  {
    id: "home",
    label: "Home",
    path: "/",
    icon: House,
    status: "available",
    keywords: "home start inbox overview",
  },
  {
    id: "search",
    label: "Search",
    path: "/search",
    icon: Search,
    status: "available",
    keywords: "find notes tasks files",
  },
  {
    id: "favorites",
    label: "Favorites",
    path: "/favorites",
    icon: Star,
    status: "available",
    keywords: "starred pinned bookmarks",
  },
  {
    id: "recent",
    label: "Recently edited",
    path: "/recent",
    icon: Clock,
    status: "available",
    keywords: "history latest updated",
  },
];

/** Section 2: core workspace modules. */
export const primaryNav: NavItem[] = [
  {
    id: "notes",
    label: "Notes",
    path: "/notes",
    icon: FileText,
    status: "available",
    keywords: "markdown documents",
  },
  { id: "projects", label: "Projects", path: "/projects", icon: FolderKanban, status: "available" },
  {
    id: "tasks",
    label: "My tasks",
    path: "/tasks",
    icon: CheckSquare,
    status: "available",
    keywords: "todo due overdue assigned",
  },
  {
    id: "calendar",
    label: "Calendar",
    path: "/calendar",
    icon: CalendarDays,
    status: "available",
    keywords: "schedule dates",
  },
  {
    id: "tags",
    label: "Tags",
    path: "/tags",
    icon: Tag,
    status: "available",
    keywords: "labels hashtags topics",
  },
  {
    id: "files",
    label: "Files",
    path: "/files",
    icon: Folder,
    status: "available",
    keywords: "attachments assets",
  },
];

/** Section 3: lifecycle & recovery. */
export const lifecycleNav: NavItem[] = [
  {
    id: "archive",
    label: "Archive",
    path: "/archive",
    icon: Archive,
    status: "available",
    keywords: "completed archived history",
  },
  {
    id: "trash",
    label: "Trash",
    path: "/trash",
    icon: Trash2,
    status: "available",
    keywords: "deleted bin restore",
  },
];

export const settingsNav: NavItem = {
  id: "settings",
  label: "Settings",
  path: "/settings",
  icon: Settings,
  status: "available",
  keywords: "preferences theme appearance",
};

export const allNavItems: NavItem[] = [...focusNav, ...primaryNav, ...lifecycleNav, settingsNav];
