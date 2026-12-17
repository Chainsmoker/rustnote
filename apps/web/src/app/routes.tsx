import { Navigate, type RouteObject } from "react-router";
import { LoginPage } from "../features/auth/LoginPage";
import { BoardPreviewPage } from "../features/boards/BoardPreviewPage";
import { CalendarPage } from "../features/calendar/CalendarPage";
import { FilesPage } from "../features/files/FilesPage";
import { FilesWorkspace } from "../features/files/FilesWorkspace";
import { SharedFolderPage } from "../features/files/SharedFolderPage";
import { HomePage } from "../features/home/HomePage";
import { NotesPage } from "../features/notes/NotesPage";
import { NotesWorkspace } from "../features/notes/NotesWorkspace";
import { ProjectDetailPage } from "../features/projects/ProjectDetailPage";
import { ProjectsPage } from "../features/projects/ProjectsPage";
import { ProjectsWorkspace } from "../features/projects/ProjectsWorkspace";
import { MyTasksPage } from "../features/tasks/MyTasksPage";
import { TagsPage } from "../features/tags/TagsPage";
import { SearchPage } from "../features/search/SearchPage";
import { SettingsPage } from "../features/settings/SettingsPage";
import {
  ArchivePage,
  FavoritesPage,
  RecentPage,
  TrashPage,
} from "../features/workspace/WorkspaceViews";
import { NotFoundPage, RouteError } from "./RouteError";
import { AppShell } from "./shell/AppShell";
import type { RouteHandle } from "./shell/TopBar";

const crumb = (label: string): RouteHandle => ({ crumb: label });

export const routes: RouteObject[] = [
  {
    path: "/login",
    element: <LoginPage />,
    errorElement: <RouteError />,
  },
  {
    path: "/share/:token",
    element: <SharedFolderPage />,
    errorElement: <RouteError />,
  },
  {
    path: "/",
    element: (
      <NotesWorkspace>
        <ProjectsWorkspace>
          <FilesWorkspace>
            <AppShell />
          </FilesWorkspace>
        </ProjectsWorkspace>
      </NotesWorkspace>
    ),
    errorElement: <RouteError />,
    children: [
      { index: true, element: <HomePage />, handle: crumb("Home") },
      { path: "favorites", element: <FavoritesPage />, handle: crumb("Favorites") },
      { path: "recent", element: <RecentPage />, handle: crumb("Recently edited") },
      {
        path: "projects",
        handle: crumb("Projects"),
        children: [
          { index: true, element: <ProjectsPage /> },
          { path: "board-preview", element: <BoardPreviewPage />, handle: crumb("Board preview") },
          // `tasks/:taskId` (the splat) deep-links to a task dialog without remounting the page.
          { path: ":projectId/*", element: <ProjectDetailPage />, handle: crumb("Project") },
        ],
      },
      {
        path: "notes",
        handle: crumb("Notes"),
        children: [
          { index: true, element: <NotesPage /> },
          { path: ":noteId", element: <NotesPage /> },
        ],
      },
      // Boards live inside each project; keep old links working.
      { path: "boards", element: <Navigate to="/projects" replace /> },
      {
        path: "calendar",
        handle: crumb("Calendar"),
        element: <CalendarPage />,
      },
      {
        path: "files",
        handle: crumb("Files"),
        element: <FilesPage />,
      },
      { path: "tasks", element: <MyTasksPage />, handle: crumb("My tasks") },
      {
        path: "tags",
        handle: crumb("Tags"),
        children: [
          { index: true, element: <TagsPage /> },
          { path: ":tag", element: <TagsPage /> },
        ],
      },
      { path: "search", element: <SearchPage />, handle: crumb("Search") },
      { path: "archive", element: <ArchivePage />, handle: crumb("Archive") },
      { path: "trash", element: <TrashPage />, handle: crumb("Trash") },
      { path: "settings", element: <SettingsPage />, handle: crumb("Settings") },
      { path: "*", element: <NotFoundPage />, handle: crumb("Not found") },
    ],
  },
];
