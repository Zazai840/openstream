import { useEffect, useState, type ComponentType } from "react";
import { coercePage, TAB_PAGES, type Page, type Navigate, type SettingsGroup, type TabPage } from "./nav";
import Home from "./pages/Home";
import History from "./pages/History";
import FileTranscription from "./pages/FileTranscription";
import Settings from "./pages/Settings";
import Permissions from "./pages/Permissions";
import Setup from "./pages/Setup";
import { FileIcon, HomeIcon, SettingsIcon, ClockIcon } from "./components/Icons";

const TAB_LABELS: Record<TabPage, string> = {
  home: "Home",
  history: "History",
  files: "Files",
  settings: "Settings",
};

const TAB_ICONS: Record<TabPage, ComponentType<{ className?: string }>> = {
  home: HomeIcon,
  history: ClockIcon,
  files: FileIcon,
  settings: SettingsIcon,
};

export default function App() {
  const [page, setPage] = useState<Page>("home");
  const [settingsGroup, setSettingsGroup] = useState<SettingsGroup | null>(null);

  const navigate: Navigate = (next, group) => {
    setSettingsGroup(next === "settings" ? (group ?? null) : null);
    setPage(next);
  };

  // The App menu's "Settings…" item and the tray ask the shell to switch
  // pages over IPC (see electron/preload.js). onNavigate returns its own
  // unsubscribe.
  useEffect(
    () =>
      window.openstream.onNavigate((next) => {
        setSettingsGroup(null);
        setPage((current) => coercePage(next, current));
      }),
    [],
  );

  return (
    <div className="shell">
      <nav className="sidebar" aria-label="Sections">
        <div className="sidebar__brand">
          <span className="sidebar__name">OpenStream</span>
          <span className="tag-beta">Beta</span>
        </div>
        <ul className="sidebar__list">
          {TAB_PAGES.map((tabPage) => {
            const Icon = TAB_ICONS[tabPage];
            return (
              <li key={tabPage}>
                <button
                  type="button"
                  className="sidebar__item"
                  aria-current={page === tabPage ? "page" : undefined}
                  onClick={() => navigate(tabPage)}
                >
                  <Icon className="sidebar__icon" />
                  {TAB_LABELS[tabPage]}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="content">
        {page === "settings" && <Settings group={settingsGroup} />}
        {page === "history" && <History navigate={navigate} />}
        {page === "files" && <FileTranscription />}
        {page === "setup" && <Setup onDone={() => navigate("home")} />}
        {page === "permissions" && <Permissions onDone={() => navigate("home")} />}
        {page === "home" && <Home navigate={navigate} />}
      </div>
    </div>
  );
}
