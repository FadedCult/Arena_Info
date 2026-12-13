import { useCallback, useEffect, useMemo, useState } from "react";
import { ControlPanel } from "./components/ControlPanel";
import { FileExplorerModal } from "./components/FileExplorerModal";
import { ConfirmDialog } from "./components/Modal";
import { RemoteControlModal } from "./components/RemoteControlModal";
import { Sidebar, type Page } from "./components/Sidebar";
import { Toast, type ToastState } from "./components/Toast";
import { sendCommand } from "./lib/api";
import { useArenaState } from "./lib/useArena";
import { ComputersPage } from "./pages/ComputersPage";
import { LogsPage } from "./pages/LogsPage";
import { SettingsPage } from "./pages/SettingsPage";
import type { Pc } from "./lib/types";

function useDesktopScale() {
  const getScale = () => {
    if (typeof window === "undefined" || window.innerWidth <= 1280) return 1;
    return Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
  };
  const [scale, setScale] = useState(getScale);

  useEffect(() => {
    const update = () => setScale(getScale());
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  return scale;
}

export default function App() {
  const scale = useDesktopScale();
  const { state, connected, fallback, error, refresh } = useArenaState();
  const [page, setPage] = useState<Page>("computers");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(true);
  const [toast, setToast] = useState<ToastState>(null);
  const [remotePc, setRemotePc] = useState<Pc | null>(null);
  const [filesPc, setFilesPc] = useState<Pc | null>(null);
  const [filesPath, setFilesPath] = useState<string | undefined>(undefined);
  const [powerConfirm, setPowerConfirm] = useState<{ pc: Pc; action: "reboot" | "shutdown" } | null>(null);
  const [powerBusy, setPowerBusy] = useState(false);
  const [fallbackNotified, setFallbackNotified] = useState(false);

  const showToast = useCallback((message: string, tone: "info" | "error" = "info") => {
    setToast({ id: Date.now(), message, tone });
  }, []);

  useEffect(() => {
    if (!state?.computers.length) {
      setSelectedId(null);
      return;
    }
    setSelectedId((current) => (current && state.computers.some((pc) => pc.id === current) ? current : state.computers[0].id));
  }, [state?.computers]);

  useEffect(() => {
    if (fallback && !fallbackNotified) {
      setFallbackNotified(true);
      showToast(error || "Нет связи с локальным сервером. Показан демонстрационный режим.", "error");
    }
    if (!fallback) setFallbackNotified(false);
  }, [fallback, fallbackNotified, error, showToast]);

  const selectedPc = useMemo(
    () => state?.computers.find((pc) => pc.id === selectedId) || null,
    [state?.computers, selectedId],
  );

  const selectPc = (pc: Pc) => {
    setSelectedId(pc.id);
    setPanelOpen(true);
    setPage("computers");
    if (typeof window !== "undefined" && window.innerWidth <= 1280) {
      window.setTimeout(() => {
        document.querySelector(".control-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 80);
    }
  };

  const openRemote = () => {
    if (!selectedPc) return;
    if (!selectedPc.online) {
      showToast("Компьютер не в сети", "error");
      return;
    }
    setRemotePc(selectedPc);
  };

  const openFiles = (pc: Pc | null = selectedPc, path?: string) => {
    if (!pc) return;
    if (!pc.online) {
      showToast("Компьютер не в сети", "error");
      return;
    }
    setFilesPath(path);
    setFilesPc(pc);
  };

  const confirmPower = async () => {
    if (!powerConfirm) return;
    setPowerBusy(true);
    try {
      await sendCommand(powerConfirm.pc.id, powerConfirm.action);
      showToast(
        powerConfirm.action === "reboot"
          ? `Команда перезагрузки отправлена: ${powerConfirm.pc.name}`
          : `Команда выключения отправлена: ${powerConfirm.pc.name}`,
      );
      setPowerConfirm(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Не удалось отправить команду", "error");
    } finally {
      setPowerBusy(false);
    }
  };

  return (
    <main className="viewport">
      <div className="app-stage" style={{ transform: `scale(${scale})` }}>
        <div className="topbar" />
        <Sidebar page={page} onNavigate={setPage} />

        {!state ? (
          <section className="dashboard loading-screen">
            <div className="loading-logo">Arena <span>info</span></div>
            <p>{connected ? "Загрузка состояния…" : "Подключение к локальному серверу…"}</p>
          </section>
        ) : (
          <>
            {page === "computers" ? (
              <ComputersPage state={state} selectedId={selectedId} panelOpen={panelOpen} onSelect={selectPc} />
            ) : null}
            {page === "logs" ? <LogsPage onToast={showToast} /> : null}
            {page === "settings" ? <SettingsPage state={state} onToast={showToast} onSaved={refresh} /> : null}

            {page === "computers" && panelOpen && selectedPc ? (
              <ControlPanel
                pc={selectedPc}
                onClose={() => setPanelOpen(false)}
                onRemote={openRemote}
                onFiles={() => openFiles(selectedPc)}
                onPower={(action) => setPowerConfirm({ pc: selectedPc, action })}
              />
            ) : null}
          </>
        )}

        {remotePc ? <RemoteControlModal pc={remotePc} onClose={() => setRemotePc(null)} onToast={showToast} /> : null}
        {filesPc ? (
          <FileExplorerModal
            pc={filesPc}
            initialPath={filesPath}
            onClose={() => setFilesPc(null)}
            onToast={showToast}
          />
        ) : null}
        {powerConfirm ? (
          <ConfirmDialog
            title={powerConfirm.action === "reboot" ? "Перезагрузить компьютер?" : "Выключить компьютер?"}
            message={
              powerConfirm.action === "reboot"
                ? `Компьютер «${powerConfirm.pc.name}» будет перезагружен. Несохранённые данные на нём могут быть потеряны.`
                : `Компьютер «${powerConfirm.pc.name}» будет выключен. Несохранённые данные на нём могут быть потеряны.`
            }
            confirmLabel={powerConfirm.action === "reboot" ? "Перезагрузить" : "Выключить"}
            danger
            busy={powerBusy}
            onConfirm={confirmPower}
            onCancel={() => setPowerConfirm(null)}
          />
        ) : null}

        <Toast toast={toast} onDone={() => setToast(null)} />
      </div>
    </main>
  );
}
