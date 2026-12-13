import { useCallback, useEffect, useRef, useState } from "react";
import { api, downloadFile, uploadFile } from "../lib/api";
import { icons } from "../lib/assets";
import { formatBytes } from "../lib/format";
import type { Pc } from "../lib/types";
import { Modal } from "./Modal";

type Entry = {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  modified: string;
  hidden: boolean;
};

type Listing = {
  path: string;
  parent: string | null;
  entries: Entry[];
  roots: string[];
};

function joinPath(base: string, name: string) {
  const separator = base.includes("\\") ? "\\" : "/";
  return `${base.replace(/[\\/]$/, "")}${separator}${name}`;
}

export function FileExplorerModal({
  pc,
  initialPath,
  onClose,
  onToast,
}: {
  pc: Pc;
  initialPath?: string;
  onClose: () => void;
  onToast: (message: string, tone?: "info" | "error") => void;
}) {
  const [listing, setListing] = useState<Listing | null>(null);
  const [pathInput, setPathInput] = useState(initialPath || "C:\\");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const uploadRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(
    async (path: string) => {
      setLoading(true);
      setError("");
      try {
        const result = await api<Listing>(`/api/computers/${encodeURIComponent(pc.id)}/files/list`, {
          method: "POST",
          body: JSON.stringify({ path }),
        });
        setListing(result);
        setPathInput(result.path);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось открыть папку");
      } finally {
        setLoading(false);
      }
    },
    [pc.id],
  );

  useEffect(() => {
    load(initialPath || "C:\\");
  }, [initialPath, load]);

  const open = (entry: Entry) => {
    if (entry.isDir) load(entry.path);
    else downloadFile(pc.id, entry.path, entry.name).catch((err) => onToast(err.message, "error"));
  };

  const remove = async (entry: Entry) => {
    if (!window.confirm(`Удалить «${entry.name}»? Это действие нельзя отменить.`)) return;
    try {
      await api(`/api/computers/${encodeURIComponent(pc.id)}/files?path=${encodeURIComponent(entry.path)}`, {
        method: "DELETE",
      });
      onToast(`Удалено: ${entry.name}`);
      await load(listing?.path || pathInput);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Не удалось удалить", "error");
    }
  };

  const upload = async (files: FileList | null) => {
    if (!files?.length || !listing) return;
    try {
      for (const file of Array.from(files)) {
        await uploadFile(pc.id, joinPath(listing.path, file.name), file);
      }
      onToast(`Загружено файлов: ${files.length}`);
      await load(listing.path);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Не удалось загрузить файл", "error");
    } finally {
      if (uploadRef.current) uploadRef.current.value = "";
    }
  };

  const openOnPc = async () => {
    try {
      await api(`/api/computers/${encodeURIComponent(pc.id)}/files/open`, {
        method: "POST",
        body: JSON.stringify({ path: listing?.path || pathInput }),
      });
      onToast("Проводник открыт на компьютере");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Не удалось открыть проводник", "error");
    }
  };

  return (
    <Modal
      title={`Файлы — ${pc.name}`}
      subtitle="Удалённый доступ к дискам игрового компьютера"
      onClose={onClose}
      className="files-modal"
    >
      <div className="file-toolbar">
        <button className="button ghost icon-button" type="button" onClick={() => listing?.parent && load(listing.parent)} disabled={!listing?.parent || loading}>
          <img src={icons.arrowLeft} alt="" /> Вверх
        </button>
        <button className="button ghost icon-button" type="button" onClick={() => load(listing?.path || pathInput)} disabled={loading}>
          <img src={icons.refresh} alt="" /> Обновить
        </button>
        <form
          className="path-form"
          onSubmit={(event) => {
            event.preventDefault();
            load(pathInput);
          }}
        >
          <input value={pathInput} onChange={(event) => setPathInput(event.target.value)} spellCheck={false} aria-label="Путь" />
          <button className="button accent" type="submit" disabled={loading}>
            Перейти
          </button>
        </form>
        <button className="button ghost icon-button" type="button" onClick={openOnPc}>
          Открыть проводник
        </button>
        <button className="button accent icon-button" type="button" onClick={() => uploadRef.current?.click()}>
          <img src={icons.upload} alt="" /> Загрузить
        </button>
        <input ref={uploadRef} type="file" multiple hidden onChange={(event) => upload(event.target.files)} />
      </div>
      <div className="drive-row">
        {(listing?.roots || ["C:\\"]).map((root) => (
          <button key={root} className={`drive-chip ${listing?.path === root ? "active" : ""}`} type="button" onClick={() => load(root)}>
            {root}
          </button>
        ))}
      </div>
      {error ? <div className="form-error">{error}</div> : null}
      <div className="file-table-wrap">
        <table className="file-table">
          <thead>
            <tr>
              <th>Имя</th>
              <th>Размер</th>
              <th>Изменён</th>
              <th aria-label="Действия" />
            </tr>
          </thead>
          <tbody>
            {loading && !listing ? (
              <tr>
                <td colSpan={4} className="table-empty">Загрузка…</td>
              </tr>
            ) : null}
            {listing?.entries.length === 0 ? (
              <tr>
                <td colSpan={4} className="table-empty">Папка пуста</td>
              </tr>
            ) : null}
            {listing?.entries.map((entry) => (
              <tr key={entry.path} onDoubleClick={() => open(entry)}>
                <td>
                  <button className="file-name" type="button" onClick={() => open(entry)} title={entry.path}>
                    <img src={entry.isDir ? icons.folder : icons.file} alt="" />
                    <span>{entry.name}</span>
                  </button>
                </td>
                <td>{entry.isDir ? "—" : formatBytes(entry.size)}</td>
                <td>{entry.modified}</td>
                <td className="file-actions">
                  {!entry.isDir ? (
                    <button className="icon-button" type="button" title="Скачать" onClick={() => downloadFile(pc.id, entry.path, entry.name).catch((err) => onToast(err.message, "error"))}>
                      <img src={icons.download} alt="" />
                    </button>
                  ) : null}
                  <button className="icon-button danger-icon" type="button" title="Удалить" onClick={() => remove(entry)}>
                    <img src={icons.trash} alt="" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="file-hint">Двойной клик открывает папку или скачивает файл. Очистка Steam: steamapps\\common и steamapps\\downloading.</p>
    </Modal>
  );
}
