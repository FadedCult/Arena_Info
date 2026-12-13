import logoUrl from "../../logo.svg";
import { icons } from "../lib/assets";

export type Page = "computers" | "logs" | "settings";

function Logo() {
  return (
    <div className="logo">
      <img className="logo-image" src={logoUrl} alt="Arena info" />
    </div>
  );
}

export function Sidebar({ page, onNavigate }: { page: Page; onNavigate: (page: Page) => void }) {
  return (
    <aside className="sidebar">
      <Logo />
      <nav aria-label="Основная навигация">
        <button
          className={`nav-item ${page === "computers" ? "active" : ""}`}
          type="button"
          onClick={() => onNavigate("computers")}
          aria-current={page === "computers" ? "page" : undefined}
        >
          <img src={icons.computers} alt="" />
          <span>Компьютеры</span>
        </button>
        <button
          className={`nav-item ${page === "logs" ? "active" : ""}`}
          type="button"
          onClick={() => onNavigate("logs")}
          aria-current={page === "logs" ? "page" : undefined}
        >
          <img src={icons.logs} alt="" />
          <span>Логи</span>
        </button>
      </nav>
      <button
        className={`nav-item settings ${page === "settings" ? "active" : ""}`}
        type="button"
        onClick={() => onNavigate("settings")}
        aria-current={page === "settings" ? "page" : undefined}
      >
        <img src={icons.settings} alt="" />
        <span>Настройки</span>
      </button>
    </aside>
  );
}
