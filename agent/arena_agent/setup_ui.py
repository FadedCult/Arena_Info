from __future__ import annotations

import platform
import tkinter as tk
from tkinter import messagebox, ttk

from .config import AgentConfig, normalize_server_url
from .metrics import MetricsCollector, cpu_name
from .system_info import hostname, os_name, primary_ip, primary_mac


def run_setup(config: AgentConfig) -> AgentConfig | None:
    """One-time first-run window. Returns the saved config or None if cancelled."""
    try:
        collector = MetricsCollector()
        sample = collector.collect()
        collector.close()
    except Exception:
        sample = {"cpu": {}, "gpu": {}}

    root = tk.Tk()
    root.title("Arena Info — настройка агента")
    root.configure(bg="#0e0f14")
    root.resizable(False, False)
    root.attributes("-topmost", True)

    style = ttk.Style(root)
    try:
        style.theme_use("clam")
    except tk.TclError:
        pass
    style.configure("TFrame", background="#11111b")
    style.configure("TLabel", background="#11111b", foreground="#b3b3b3", font=("Segoe UI", 10))
    style.configure("Title.TLabel", foreground="#e6e6e6", font=("Segoe UI", 16, "bold"))
    style.configure("Accent.TLabel", foreground="#afda35", font=("Segoe UI", 10, "bold"))
    style.configure("TEntry", fieldbackground="#1f1e2c", foreground="#e6e6e6", insertcolor="#e6e6e6")
    style.configure("TButton", font=("Segoe UI", 10))

    frame = ttk.Frame(root, padding=24)
    frame.pack(fill="both", expand=True)
    ttk.Label(frame, text="Arena Info", style="Title.TLabel").grid(row=0, column=0, columnspan=2, sticky="w")
    ttk.Label(frame, text="Проверьте параметры компьютера перед первым запуском", style="Accent.TLabel").grid(
        row=1, column=0, columnspan=2, sticky="w", pady=(2, 16)
    )

    detected = [
        ("Имя в Windows", hostname()),
        ("IP-адрес", primary_ip()),
        ("MAC-адрес", primary_mac()),
        ("Процессор", cpu_name()),
        ("Видеокарта", sample.get("gpu", {}).get("name") or "не определена"),
        ("Система", os_name()),
        ("Архитектура", platform.machine()),
    ]
    for index, (label, value) in enumerate(detected):
        ttk.Label(frame, text=label).grid(row=2 + index, column=0, sticky="w", pady=2)
        ttk.Label(frame, text=str(value), foreground="#e6e6e6").grid(row=2 + index, column=1, sticky="w", padx=(18, 0), pady=2)

    row = 2 + len(detected) + 1
    ttk.Separator(frame).grid(row=row, column=0, columnspan=2, sticky="ew", pady=12)
    row += 1
    ttk.Label(frame, text="Имя компьютера в админке").grid(row=row, column=0, sticky="w", pady=4)
    name_var = tk.StringVar(value=config.name or hostname())
    name_entry = ttk.Entry(frame, textvariable=name_var, width=42)
    name_entry.grid(row=row, column=1, sticky="ew", padx=(18, 0), pady=4)
    row += 1
    ttk.Label(frame, text="Адрес сервера админки").grid(row=row, column=0, sticky="w", pady=4)
    server_var = tk.StringVar(value=config.server_url or "http://127.0.0.1:17001")
    ttk.Entry(frame, textvariable=server_var, width=42).grid(row=row, column=1, sticky="ew", padx=(18, 0), pady=4)
    row += 1
    ttk.Label(frame, text="Ключ агента").grid(row=row, column=0, sticky="w", pady=4)
    key_var = tk.StringVar(value=config.key)
    ttk.Entry(frame, textvariable=key_var, width=42).grid(row=row, column=1, sticky="ew", padx=(18, 0), pady=4)
    row += 1
    ttk.Label(
        frame,
        text="Имя можно изменить здесь до первого подключения. Ключ выдаётся в настройках админки.",
        foreground="#747480",
    ).grid(row=row, column=0, columnspan=2, sticky="w", pady=(8, 12))
    row += 1

    result: dict = {"config": None}

    def save():
        name = name_var.get().strip()
        server = normalize_server_url(server_var.get())
        key = key_var.get().strip()
        if not name:
            messagebox.showerror("Arena Info", "Укажите имя компьютера", parent=root)
            return
        if not server.startswith(("http://", "https://")):
            messagebox.showerror("Arena Info", "Адрес сервера должен начинаться с http:// или https://", parent=root)
            return
        if not key:
            messagebox.showerror("Arena Info", "Укажите ключ агента", parent=root)
            return
        config.name = name
        config.server_url = server
        config.key = key
        config.first_run_done = True
        result["config"] = config
        root.destroy()

    def cancel():
        root.destroy()

    buttons = ttk.Frame(frame)
    buttons.grid(row=row, column=0, columnspan=2, sticky="e", pady=(8, 0))
    ttk.Button(buttons, text="Отмена", command=cancel).pack(side="left", padx=(0, 8))
    ttk.Button(buttons, text="Сохранить и запустить", command=save).pack(side="left")

    root.protocol("WM_DELETE_WINDOW", cancel)
    root.update_idletasks()
    width = max(720, root.winfo_reqwidth())
    height = root.winfo_reqheight()
    x = (root.winfo_screenwidth() - width) // 2
    y = (root.winfo_screenheight() - height) // 2
    root.geometry(f"{width}x{height}+{x}+{y}")
    root.mainloop()
    return result["config"]
