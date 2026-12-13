// ==UserScript==
// @name         Arena Info — SmartShell PC overlay
// @namespace    https://arena.local/
// @version      0.1.1
// @description  Метрики и управление игровыми ПК Arena Info в карте клуба SmartShell
// @match        *://*.smartshell.gg/*
// @match        *://smartshell.gg/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @connect      127.0.0.1
// @connect      localhost
// @run-at       document-idle
// ==/UserScript==

(() => {
  "use strict";

  const DEFAULT_BASE = "http://127.0.0.1:17001";
  const base = () => String(GM_getValue("arenaBase", DEFAULT_BASE)).replace(/\/+$/, "");
  const token = () => String(GM_getValue("arenaToken", "") || "");
  let currentHostId = null;
  let currentCardNumber = "";
  let lastRenderKey = "";
  let cache = { at: 0, computers: [], hosts: [] };
  let decorateTimer = null;

  function request(method, path, body) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method,
        url: `${base()}${path}`,
        headers: {
          "content-type": "application/json",
          ...(token() ? { "x-arena-token": token() } : {}),
        },
        data: body === undefined ? undefined : JSON.stringify(body),
        timeout: 8000,
        onload(response) {
          let data = null;
          try {
            data = JSON.parse(response.responseText || "{}");
          } catch {
            data = { error: response.responseText || `HTTP ${response.status}` };
          }
          if (response.status >= 200 && response.status < 300) resolve(data);
          else reject(new Error(data?.error || `HTTP ${response.status}`));
        },
        onerror() {
          reject(new Error("Arena Core недоступен. Проверьте, что приложение запущено."));
        },
        ontimeout() {
          reject(new Error("Arena Core не ответил вовремя."));
        },
      });
    });
  }

  async function loadComputers(force = false) {
    if (!force && Date.now() - cache.at < 1500) return cache;
    const data = await request("GET", "/api/ext/computers");
    cache = { at: Date.now(), computers: data.computers || [], hosts: data.hosts || [] };
    return cache;
  }

  function normalize(value) {
    return String(value || "").toLowerCase().replace(/[^a-z0-9а-яё]/gi, "");
  }

  function findComputer(hostId, cardNumber) {
    const direct = cache.computers.find((item) => String(item.smartShellHostId) === String(hostId));
    if (direct) return direct;
    const number = String(cardNumber || "").trim();
    const host = cache.hosts.find((item) => String(item.id) === String(hostId));
    const hostNames = [host?.alias, host?.dnsName, host?.name].filter(Boolean).map(normalize);
    const candidates = cache.computers.filter((item) => {
      const names = [item.name, item.hostname, item.smartShellHost?.alias].filter(Boolean).map(normalize);
      if (hostNames.some((name) => names.includes(name))) return true;
      if (!number) return false;
      return names.some((name) => name.endsWith(number) || name.includes(`pc${number}`) || name.includes(`vip${number}`));
    });
    return candidates.length === 1 ? candidates[0] : null;
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (n < 1024) return `${n} Б`;
    if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} КБ`;
    if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} МБ`;
    return `${(n / 1024 ** 3).toFixed(2)} ГБ`;
  }

  function metric(value, suffix = "%") {
    return value === null || value === undefined || Number(value) === 0 ? "—" : `${value}${suffix}`;
  }

  function bar(value) {
    const pct = Math.max(0, Math.min(100, Number(value) || 0));
    return `<span class="bar"><i style="width:${pct}%"></i></span>`;
  }

  function panelHtml(computer, hostId) {
    if (!computer) {
      return `<div class="panel"><div class="head"><span class="brand">ARENA</span><span class="badge off">НЕ СОПОСТАВЛЕН</span></div>
        <div class="muted">Локальный агент для SmartShell host #${escapeHtml(hostId)} не найден.</div>
        <div class="muted small">Проверьте сопоставление хоста в настройках Arena Core.</div></div>`;
    }
    const online = Boolean(computer.online);
    const diskD = computer.hasDiskD ? `<div class="row"><span class="label">Диск D:</span><b class="wide">${metric(computer.diskD)}</b></div>` : "";
    const totalPower = Number(computer.powerTotal) || (Number(computer.cpuPower) || 0) + (Number(computer.gpuPower) || 0);
    const rustDesk = computer.rustDeskId
      ? `<button data-action="rustdesk">Управление RustDesk</button>`
      : `<button data-action="set-rustdesk" class="ghost">Задать RustDesk ID</button>`;
    const cleanup = Array.isArray(computer.cleanupPaths) && computer.cleanupPaths.length
      ? `<button data-action="cleanup" class="ghost">Очистка диска</button>`
      : `<button class="ghost" disabled title="Папки очистки ещё не заданы">Очистка диска</button>`;
    return `<div class="panel">
      <div class="head"><span class="brand">ARENA</span><span class="badge ${online ? "on" : "off"}">${online ? "ОНЛАЙН" : "ОФЛАЙН"}</span></div>
      <div class="name">${escapeHtml(computer.name || computer.hostname || computer.id)} <span class="muted small">${escapeHtml(computer.ip || "")}</span>${totalPower ? `<span class="power-badge">${Math.round(totalPower)} Вт</span>` : ""}</div>
      <div class="metrics">
        <div class="row"><span class="label">CPU</span><b>${metric(computer.cpuTemp, "°")}</b><b>${metric(computer.cpuPower, " Вт")}</b>${bar(computer.cpu)}</div>
        <div class="row"><span class="label">GPU</span><b>${metric(computer.gpuTemp, "°")}</b><b>${metric(computer.gpuPower, " Вт")}</b>${bar(computer.gpu)}</div>
        <div class="row"><span class="label">Вент.</span><b class="wide">${computer.fan ? `${computer.fan} RPM` : "—"}</b></div>
        <div class="row"><span class="label">Диск C:</span><b class="wide">${metric(computer.diskC)}</b></div>
        ${diskD}
        <div class="row net"><span class="label">Сеть</span><span class="net-value">↓ ${metric(computer.down, "")}</span><span class="net-value">↑ ${metric(computer.up, "")}</span><span class="net-unit">Мбит/с</span></div>
      </div>
      <div class="actions">
        ${rustDesk}
        ${cleanup}
        ${online ? `<button data-action="reboot" class="ghost">Перезагрузка</button><button data-action="shutdown" class="danger">Выключение</button>` : `<button data-action="wake">Включить (WOL)</button>`}
      </div>
      <div class="status" data-status></div>
      <div class="foot"><span>host #${escapeHtml(hostId)}</span><span>${escapeHtml(computer.rustDeskId ? `RustDesk ${computer.rustDeskId}` : "RustDesk ID не задан")}</span></div>
    </div>`;
  }

  function bindPanel(host, computer) {
    host.shadowRoot.querySelectorAll("button[data-action]").forEach((button) => {
      button.addEventListener("click", async (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!computer) return;
        const action = button.dataset.action;
        const status = host.shadowRoot.querySelector("[data-status]");
        const setStatus = (text, error = false) => {
          if (!status) return;
          status.textContent = text;
          status.className = `status${error ? " error" : ""}`;
        };
        button.disabled = true;
        try {
          if (action === "set-rustdesk") {
            const id = prompt("RustDesk ID для этого компьютера:", computer.rustDeskId || "");
            if (!id) return;
            await request("PATCH", `/api/ext/computers/${encodeURIComponent(computer.id)}`, { rustDeskId: id.trim() });
            setStatus("RustDesk ID сохранён");
            await loadComputers(true);
            lastRenderKey = "";
            decorateTooltip(true);
            return;
          }
          if (action === "rustdesk") {
            setStatus("Запускаю RustDesk…");
            await request("POST", `/api/ext/computers/${encodeURIComponent(computer.id)}/rustdesk`, {});
            setStatus("RustDesk запущен");
          } else if (action === "cleanup") {
            setStatus("Очищаю папки…");
            const result = await request("POST", `/api/ext/computers/${encodeURIComponent(computer.id)}/cleanup`, {});
            const freed = result?.result?.freedBytes || 0;
            const errors = result?.result?.errors?.length || 0;
            setStatus(`Очищено: ${formatBytes(freed)}${errors ? `, ошибок: ${errors}` : ""}`, errors > 0);
          } else {
            setStatus(action === "wake" ? "Отправляю Wake-on-LAN…" : "Отправляю команду…");
            await request("POST", `/api/ext/computers/${encodeURIComponent(computer.id)}/action`, { action });
            setStatus(action === "wake" ? "Wake-on-LAN отправлен" : "Команда отправлена");
          }
          await loadComputers(true);
        } catch (err) {
          setStatus(err.message || "Ошибка", true);
        } finally {
          button.disabled = false;
        }
      });
    });
  }

  function tooltip() {
    return document.querySelector('[class*="Tooltip_container"]');
  }

  function decorateTooltip(force = false) {
    const tip = tooltip();
    if (!tip || !currentHostId) return;
    const existing = tip.querySelector(".arena-ext-host");
    const key = `${currentHostId}:${cache.at}:${force}`;
    if (existing && existing.dataset.key === key && !force) return;
    const computer = findComputer(currentHostId, currentCardNumber);
    const host = existing || document.createElement("div");
    host.className = "arena-ext-host";
    host.dataset.key = key;
    if (!host.shadowRoot) host.attachShadow({ mode: "open" });
    host.shadowRoot.innerHTML = `<style>
      :host { all: initial; display:block; }
      .panel { box-sizing:border-box; width:100%; max-width:100%; min-width:0; margin-top:10px; padding-top:10px; border-top:1px solid rgba(255,255,255,.10); color:#e8e8ee; font:12px/1.45 Inter, "Segoe UI", system-ui, sans-serif; }
      .head,.foot { display:flex; align-items:center; justify-content:space-between; gap:8px; }
      .brand { color:#afda35; font-weight:800; letter-spacing:.08em; font-size:11px; }
      .badge { border-radius:999px; padding:2px 7px; font-size:9px; font-weight:700; letter-spacing:.04em; }
      .badge.on { color:#afda35; background:rgba(175,218,53,.12); }
      .badge.off { color:#ff777a; background:rgba(255,56,60,.12); }
      .name { display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin:6px 0; font-weight:700; font-size:14px; }
      .power-badge { border-radius:999px; padding:2px 7px; color:#afda35; background:rgba(175,218,53,.12); font-size:11px; font-weight:600; }
      .muted { color:#8b8b98; }
      .small { font-size:10px; font-weight:400; }
      .metrics { display:grid; gap:4px; margin:8px 0 10px; color:#c7c7d2; }
      .row { display:grid; grid-template-columns:42px 46px 54px minmax(30px,1fr); align-items:center; gap:5px; min-height:20px; }
      .row .label { color:#b3b3b3; font-size:12px; }
      .row b { color:#edf4fa; font-size:14px; font-weight:500; letter-spacing:-.02em; }
      .row b.wide { grid-column:2 / -1; }
      .bar { display:block; width:100%; height:6px; overflow:hidden; border-radius:999px; background:rgba(179,179,179,.25); }
      .bar i { display:block; height:100%; border-radius:inherit; background:rgba(52,199,89,.75); }
      .row.net { grid-template-columns:42px minmax(0,1fr) minmax(0,1fr) auto; }
      .net-value { color:#edf4fa; font-size:14px; font-weight:500; white-space:nowrap; font-variant-numeric:tabular-nums; }
      .net-unit { color:#8b8b98; font-size:9px; white-space:nowrap; }
      .actions { display:flex; flex-wrap:wrap; gap:5px; }
      button { appearance:none; border:1px solid rgba(255,255,255,.14); border-radius:5px; background:#202033; color:#eee; padding:5px 8px; font:11px Inter,"Segoe UI",sans-serif; cursor:pointer; }
      button:hover { border-color:#afda35; color:#fff; }
      button:disabled { opacity:.42; cursor:not-allowed; }
      button.ghost { background:transparent; }
      button.danger { border-color:rgba(255,56,60,.35); color:#ff9a9b; }
      .status { min-height:16px; margin-top:6px; color:#afda35; font-size:10px; }
      .status.error { color:#ff777a; }
      .foot { margin-top:7px; color:#6f6f7d; font-size:9px; }
    </style>${panelHtml(computer, currentHostId)}`;
    if (!existing) tip.appendChild(host);
    bindPanel(host, computer);
  }

  function onPointerOver(event) {
    const card = event.target.closest?.("[data-id]");
    if (!card || !String(card.className || "").includes("Host_container")) return;
    currentHostId = card.getAttribute("data-id");
    currentCardNumber = card.querySelector('[class*="Host_num"]')?.textContent?.trim() || "";
    lastRenderKey = "";
    loadComputers().then(() => decorateTooltip(true)).catch(() => undefined);
    clearTimeout(decorateTimer);
    decorateTimer = setTimeout(() => decorateTooltip(true), 120);
    setTimeout(() => decorateTooltip(), 450);
  }

  function watchTooltip() {
    const observer = new MutationObserver(() => {
      if (tooltip() && currentHostId) decorateTooltip();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    setInterval(() => {
      if (tooltip() && currentHostId) decorateTooltip();
    }, 700);
  }

  function configure() {
    const nextBase = prompt("Arena Core URL:", base());
    if (nextBase) GM_setValue("arenaBase", nextBase.trim().replace(/\/+$/, ""));
    const nextToken = prompt("Токен расширения (можно оставить пустым на этом же ПК):", token());
    if (nextToken !== null) GM_setValue("arenaToken", nextToken.trim());
    cache.at = 0;
  }

  GM_registerMenuCommand("Arena: настроить подключение", configure);
  document.addEventListener("pointerover", onPointerOver, true);
  document.addEventListener("mouseover", onPointerOver, true);
  watchTooltip();
  loadComputers().catch(() => undefined);
})();
