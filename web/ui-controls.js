(() => {
  const CSS_ID = "promo-ui-controls-css";
  if (!document.getElementById(CSS_ID)) {
    const st = document.createElement("style");
    st.id = CSS_ID;
    st.textContent = `
      .pui-dd { position: relative; display: inline-flex; width: 100%; min-width: 0; }
      .pui-dd-btn {
        width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 8px;
        background: linear-gradient(180deg, rgba(20, 26, 40, 0.96), rgba(10, 14, 23, 0.98));
        border: 1px solid rgba(255, 255, 255, 0.13);
        color: #f4f6fb; border-radius: 10px; padding: 7px 10px; font-size: 12px; font-weight: 600;
        cursor: pointer; transition: border-color .15s, box-shadow .15s, background .15s; text-align: left; min-width: 0;
        font-family: inherit;
      }
      .pui-dd.compact .pui-dd-btn { padding: 5px 9px; border-radius: 8px; font-size: 11.5px; }
      .pui-dd-btn:hover { border-color: rgba(255, 255, 255, 0.28); background: rgba(26, 34, 52, 0.98); }
      .pui-dd-btn[aria-expanded="true"] {
        border-color: #60a5fa;
        box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.18);
      }
      .pui-dd-val { display: flex; align-items: center; gap: 7px; min-width: 0; flex: 1; }
      .pui-dd-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .pui-dd-swatch {
        width: 10px; height: 10px; border-radius: 99px; flex-shrink: 0;
        border: 1px solid rgba(255,255,255,0.28);
      }
      .pui-dd-chev { width: 14px; height: 14px; flex-shrink: 0; opacity: 0.65; transition: transform .16s; }
      .pui-dd-btn[aria-expanded="true"] .pui-dd-chev { transform: rotate(180deg); opacity: 1; }
      .pui-dd-menu {
        position: fixed; z-index: 9999; min-width: 210px; max-height: 300px; overflow-y: auto;
        background: rgba(13, 18, 30, 0.96); backdrop-filter: blur(18px); -webkit-backdrop-filter: blur(18px);
        border: 1px solid rgba(255, 255, 255, 0.16); border-radius: 12px; padding: 5px;
        box-shadow: 0 22px 60px rgba(0, 0, 0, 0.72), 0 0 0 1px rgba(255, 255, 255, 0.04) inset;
        display: none; flex-direction: column; gap: 2px;
      }
      .pui-dd-menu.open { display: flex; }
      .pui-dd-item {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        width: 100%; border: 0; background: transparent; color: #e2e8f0; border-radius: 8px;
        padding: 7px 9px; font-size: 12px; text-align: left; cursor: pointer; font-family: inherit;
        transition: background .12s, color .12s;
      }
      .pui-dd-item:hover, .pui-dd-item.focused { background: rgba(59, 130, 246, 0.16); color: #fff; }
      .pui-dd-item.selected { background: rgba(217, 78, 42, 0.22); color: #fff; font-weight: 700; }
      .pui-dd-item-main { display: flex; align-items: center; gap: 7px; min-width: 0; flex: 1; }
      .pui-dd-desc { font-size: 10.5px; color: #94a3b8; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .pui-dd-badge {
        font-size: 10px; padding: 1px 6px; border-radius: 999px;
        background: rgba(255,255,255,0.09); color: #93c5fd; flex-shrink: 0;
      }
      .pui-dd-check { font-size: 12px; color: #fb923c; flex-shrink: 0; font-weight: 800; }
    `;
    document.head.appendChild(st);
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatPoints(micro) {
    const n = Number(micro || 0) / 1_000_000;
    return Number.isInteger(n) ? `${n}` : n.toFixed(2).replace(/\.?0+$/, "");
  }

  const instances = new Set();
  function closeAllExcept(keep) {
    instances.forEach((inst) => { if (inst !== keep) inst.close(); });
  }
  document.addEventListener("mousedown", (e) => {
    instances.forEach((inst) => {
      if (!inst.root.contains(e.target) && !inst.menu.contains(e.target)) inst.close();
    });
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeAllExcept(null);
  });
  window.addEventListener("resize", () => closeAllExcept(null));

  function createDropdown(mountEl, config = {}) {
    if (!mountEl) return null;
    mountEl.innerHTML = "";
    let options = Array.isArray(config.options) ? config.options : [];
    let value = config.value !== undefined ? String(config.value) : (options[0]?.value !== undefined ? String(options[0].value) : "");
    const onChange = typeof config.onChange === "function" ? config.onChange : () => {};

    const root = document.createElement("div");
    root.className = `pui-dd${config.compact ? " compact" : ""}`;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "pui-dd-btn";
    btn.setAttribute("role", "combobox");
    btn.setAttribute("aria-expanded", "false");
    if (config.title) btn.title = config.title;
    root.appendChild(btn);
    mountEl.appendChild(root);

    const menu = document.createElement("div");
    menu.className = "pui-dd-menu";
    menu.setAttribute("role", "listbox");
    document.body.appendChild(menu);

    let focusIdx = -1;

    function syncTrigger() {
      const found = options.find((o) => String(o.value) === String(value));
      const lbl = found ? found.label : (config.placeholder || "请选择");
      const sw = found?.swatch ? `<span class="pui-dd-swatch" style="background:${escapeHtml(found.swatch)}"></span>` : "";
      btn.innerHTML = `
        <span class="pui-dd-val">${sw}<span class="pui-dd-label">${escapeHtml(lbl)}</span></span>
        <svg class="pui-dd-chev" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 7.5L10 12.5L15 7.5"/></svg>
      `;
    }

    function renderMenu() {
      menu.innerHTML = "";
      options.forEach((opt, idx) => {
        const selected = String(opt.value) === String(value);
        const item = document.createElement("button");
        item.type = "button";
        item.className = `pui-dd-item${selected ? " selected" : ""}${idx === focusIdx ? " focused" : ""}`;
        item.setAttribute("role", "option");
        item.setAttribute("aria-selected", selected ? "true" : "false");
        const sw = opt.swatch ? `<span class="pui-dd-swatch" style="background:${escapeHtml(opt.swatch)}"></span>` : "";
        const desc = opt.desc ? `<div class="pui-dd-desc">${escapeHtml(opt.desc)}</div>` : "";
        const badge = opt.badge ? `<span class="pui-dd-badge">${escapeHtml(opt.badge)}</span>` : "";
        item.innerHTML = `
          <div class="pui-dd-item-main">
            ${sw}
            <div style="min-width:0; flex:1;">
              <div style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(opt.label)}</div>
              ${desc}
            </div>
          </div>
          ${badge}
          ${selected ? `<span class="pui-dd-check">✓</span>` : ""}
        `;
        item.addEventListener("click", (e) => {
          e.stopPropagation();
          const nextVal = String(opt.value);
          const changed = nextVal !== String(value);
          value = nextVal;
          syncTrigger();
          close();
          if (changed) onChange(value, opt);
        });
        menu.appendChild(item);
      });
    }

    function positionMenu() {
      const rect = btn.getBoundingClientRect();
      const mw = Math.max(rect.width, config.minMenuWidth || 210);
      const maxH = 290;
      const spaceBelow = window.innerHeight - rect.bottom - 10;
      const openUp = spaceBelow < 180 && rect.top > spaceBelow;
      menu.style.width = `${Math.min(mw, window.innerWidth - 20)}px`;
      menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - mw - 12))}px`;
      if (openUp) {
        menu.style.top = "auto";
        menu.style.bottom = `${window.innerHeight - rect.top + 6}px`;
        menu.style.maxHeight = `${Math.min(maxH, rect.top - 12)}px`;
      } else {
        menu.style.bottom = "auto";
        menu.style.top = `${rect.bottom + 6}px`;
        menu.style.maxHeight = `${Math.min(maxH, Math.max(140, spaceBelow))}px`;
      }
    }

    function open() {
      closeAllExcept(api);
      focusIdx = Math.max(0, options.findIndex((o) => String(o.value) === String(value)));
      renderMenu();
      positionMenu();
      menu.classList.add("open");
      btn.setAttribute("aria-expanded", "true");
    }

    function close() {
      menu.classList.remove("open");
      btn.setAttribute("aria-expanded", "false");
    }

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (menu.classList.contains("open")) close();
      else open();
    });

    btn.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (!menu.classList.contains("open")) open();
        else {
          focusIdx = (focusIdx + (e.key === "ArrowDown" ? 1 : -1) + options.length) % Math.max(1, options.length);
          renderMenu();
        }
      } else if (e.key === "Enter" && menu.classList.contains("open")) {
        e.preventDefault();
        const item = menu.children[focusIdx];
        if (item) item.click();
      }
    });

    const api = {
      root,
      menu,
      open,
      close,
      getValue() { return value; },
      setValue(v) { value = String(v ?? ""); syncTrigger(); },
      setOptions(nextOpts, nextVal) {
        options = Array.isArray(nextOpts) ? nextOpts : [];
        if (nextVal !== undefined) value = String(nextVal);
        syncTrigger();
      },
      destroy() {
        close();
        menu.remove();
        instances.delete(api);
      },
    };
    instances.add(api);
    syncTrigger();
    return api;
  }

  window.PromoUI = {
    createDropdown,
    formatPoints,
    escapeHtml,
    closeAll() { closeAllExcept(null); },
  };
})();
