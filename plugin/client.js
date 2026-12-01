window.__ModuleLoader__.load({
  id: "dsh-bi-session-doctor",
  factory: (require) => {
    const API = "/api/bi-session-doctor";
    const PANEL_ID = "bi-session-doctor";
    const EVENT = "dsh-bi-doctor-open";
    const COPY = {
      zh: {
        "panel.title": "会话医生 (catalog)",
        "panel.sub": "选择本机会话，或粘贴 .zstd 的 base64，检查并修复 subagent/catalog 版本不匹配。修复写盘后需完全重启应用。",
        "tab.disk": "选择会话",
        "tab.paste": "粘贴会话",
        "scan": "刷新列表",
        "pickHint": "点一条会话查看检查结果；「预览修复」不写盘，「修复并写盘」会先备份。",
        "empty": "还没有扫描结果",
        "rootLabel": "会话根目录",
        "rootPlaceholder": "留空使用默认目录",
        "pasteLabel": "会话文件 base64（session.v4.jsonl.zstd）",
        "pasteHint": "直接粘贴文件内容的 base64，或 data:...;base64,...。",
        "inspect": "检查",
        "preview": "预览修复",
        "apply": "修复并写盘",
        "pastePreview": "检查并预览修复",
        "download": "下载修复结果",
        "close": "关闭",
        "back": "返回会话",
        "busy": "处理中…",
        "confirm.apply": "将改写该会话文件并先留 .bak 备份。确定？",
        "paste.applyHint": "粘贴的内容只能预览并下载修复结果；要写盘请从「选择会话」里选本机会话。",
        "sidebar.aria": "会话医生·catalog",
        "sidebar.title": "检查并修复 catalog 版本导致的会话加载失败",
        "toast.pickFirst": "先在列表里选一个会话",
        "toast.pasteFirst": "先粘贴会话内容的 base64",
        "ok": "检查通过，没有需要修复的 catalog 条目。",
        "reqFail": "请求失败：{msg}。若是 not found，请先完全重启应用。",
        "summary": "catalog {count} 条，需修复 {changed} 条。",
        "applied": "已写盘，备份：{backup}。请完全重启应用。",
      },
      en: {
        "panel.title": "Session doctor (catalog)",
        "panel.sub": "Pick a local session or paste a .zstd base64 to diagnose and repair subagent/catalog version mismatches. A full restart is required after a repair.",
        "tab.disk": "Pick session",
        "tab.paste": "Paste session",
        "scan": "Refresh list",
        "pickHint": "Pick a session to inspect; Preview writes nothing, Apply backs up before writing.",
        "empty": "No scan result yet",
        "rootLabel": "Session root",
        "rootPlaceholder": "leave blank for default",
        "pasteLabel": "Session file base64 (session.v4.jsonl.zstd)",
        "pasteHint": "Paste raw base64 or a data:...;base64,... URL.",
        "inspect": "Inspect",
        "preview": "Preview repair",
        "apply": "Repair & write",
        "pastePreview": "Inspect & preview repair",
        "download": "Download repaired result",
        "close": "Close",
        "back": "Back to chat",
        "busy": "Working…",
        "confirm.apply": "This rewrites the session file and keeps a .bak backup first. Continue?",
        "paste.applyHint": "Pasted content can only be previewed and downloaded; to write to disk, pick a local session in the Pick session tab.",
        "sidebar.aria": "Session doctor (catalog)",
        "sidebar.title": "Inspect and repair catalog-version session load failures",
        "toast.pickFirst": "Pick a session from the list first",
        "toast.pasteFirst": "Paste the session base64 first",
        "ok": "Healthy — no catalog entries need repair.",
        "reqFail": "Request failed: {msg}. If not found, fully restart the application first.",
        "summary": "{count} catalogs, {changed} to repair.",
        "applied": "Written. Backup: {backup}. Fully restart the application.",
      },
    };
    let localeId = "zh";
    function T(key, params) {
      let text = COPY[localeId]?.[key] ?? COPY.en[key] ?? key;
      if (params) for (const k of Object.keys(params)) text = text.replaceAll("{" + k + "}", String(params[k]));
      return text;
    }
    function api(path, opts) {
      return fetch(path, opts).then(async (res) => {
        const text = await res.text();
        let body = {};
        try { body = text ? JSON.parse(text) : {}; } catch { body = { error: text }; }
        if (!res.ok) throw new Error(body.error || res.statusText || String(res.status));
        return body;
      });
    }
    function toast(message) {
      const el = document.createElement("div");
      el.textContent = message;
      el.className = "bd-toast";
      document.body.appendChild(el);
      setTimeout(() => el.remove(), 2600);
    }
    function serviceOf(ctx, name) {
      if (typeof ctx?.get === "function") {
        try { const s = ctx.get(name); if (s) return s; } catch { /* no such service */ }
      }
      try { return ctx?.[name]; } catch { return undefined; }
    }
    function ensureCss() {
      if (document.querySelector("style[data-plugin-css='dsh-bi-session-doctor']")) return;
      const tag = document.createElement("style");
      tag.dataset.pluginCss = "dsh-bi-session-doctor";
      document.head.appendChild(tag);
      fetch(API + "/ui.css").then((r) => r.text()).then((css) => { tag.textContent = css; }).catch(() => {});
    }
    const escapeHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

    function createPanel() {
      const state = { tab: "disk", root: "", rows: [], selected: "", result: null, busy: "", error: "", downloadBase64: "" };

      // Build the shell once. The pasted base64 can be tens of megabytes, so
      // the textarea is created here and never passed through innerHTML again.
      const shell = document.createElement("div");
      shell.className = "bd-page";
      shell.dataset.biDoctorPage = "";
      shell.innerHTML =
        '<h2>' + T("panel.title") + '</h2>' +
        '<p>' + T("panel.sub") + '</p>' +
        '<div class="bd-row"><button data-act="back"></button></div>' +
        '<div class="bd-tabs">' +
          '<button data-act="tab-disk"></button>' +
          '<button data-act="tab-paste"></button>' +
        '</div>' +
        '<div data-role="diskPane"></div>' +
        '<div data-role="pastePane" hidden>' +
          '<label data-role="pasteLabel"></label>' +
          '<textarea data-role="paste" spellcheck="false"></textarea>' +
          '<p class="bd-hint" data-role="pasteHint"></p>' +
          '<div class="bd-row">' +
            '<button data-act="paste-preview"></button>' +
            '<button data-act="download" hidden></button>' +
          '</div>' +
        '</div>' +
        '<div data-role="status"></div>';
      const diskPane = shell.querySelector('[data-role="diskPane"]');
      const pastePane = shell.querySelector('[data-role="pastePane"]');
      const status = shell.querySelector('[data-role="status"]');
      const textarea = shell.querySelector('textarea[data-role="paste"]');

      function renderDisk() {
        diskPane.innerHTML =
          '<div class="bd-row"><label>' + T("rootLabel") +
            ' <input data-role="root" placeholder="' + T("rootPlaceholder") + '" value="' + escapeHtml(state.root) + '" size="44">' +
          '</label><button data-act="scan"' + (state.busy ? " disabled" : "") + '>' + T("scan") + '</button></div>' +
          (state.rows.length
            ? '<ul class="bd-list">' + state.rows.map((s) =>
                '<li data-id="' + escapeHtml(s.id) + '"' + (s.id === state.selected ? ' data-selected' : "") +
                '><span>' + escapeHtml(s.label) + '</span></li>'
              ).join("") + '</ul>'
            : '<p>' + T("empty") + '</p>') +
          '<p>' + T("pickHint") + '</p>' +
          '<div class="bd-row">' +
            '<button data-act="inspect"' + (state.busy ? " disabled" : "") + '>' + T("inspect") + '</button>' +
            '<button data-act="preview"' + (state.busy ? " disabled" : "") + '>' + T("preview") + '</button>' +
            '<button data-act="apply"' + (state.busy ? " disabled" : "") + '>' + T("apply") + '</button>' +
          '</div>';
      }
      function renderStatus() {
        let html = "";
        if (state.busy) html += '<p>' + T("busy") + '</p>';
        if (state.error) html += '<pre class="bd-bad">' + escapeHtml(state.error) + '</pre>';
        if (state.result) {
          const r = state.result;
          const view = { ...r };
          delete view.repairedBase64; // never put megabytes of base64 into innerHTML
          let summary = T("summary", { count: r.before?.catalogCount ?? "?", changed: r.changed ?? "?" });
          if (r.applied) summary += " " + T("applied", { backup: r.backup || "" });
          html += '<p>' + escapeHtml(summary) + '</p><pre>' + escapeHtml(JSON.stringify(view, null, 2)) + '</pre>';
        }
        status.innerHTML = html;
        // Refresh the labels of the paste-pane buttons without touching textarea
        // value (innerHTML would wipe multi-megabyte pasted content).
        shell.querySelector('[data-act="paste-preview"]').textContent = T("pastePreview");
        shell.querySelector('[data-act="paste-preview"]').disabled = !!state.busy;
        shell.querySelector('[data-act="download"]').textContent = T("download");
      }
      function render() {
        shell.querySelector('[data-act="back"]').textContent = T("back");
        shell.querySelector('[data-act="tab-disk"]').textContent = T("tab.disk");
        shell.querySelector('[data-act="tab-paste"]').textContent = T("tab.paste");
        shell.querySelector('[data-act="paste-preview"]').textContent = T("pastePreview");
        shell.querySelector('[data-act="paste-preview"]').disabled = !!state.busy;
        shell.querySelector('[data-act="download"]').textContent = T("download");
        shell.querySelector('[data-role="pasteLabel"]').textContent = T("pasteLabel");
        shell.querySelector('[data-role="pasteHint"]').textContent = T("paste.applyHint");
        shell.querySelector('textarea[data-role="paste"]').placeholder = T("pasteHint");
        diskPane.hidden = state.tab !== "disk";
        pastePane.hidden = state.tab !== "paste";
        renderDisk();
        renderStatus();
        shell.querySelector('[data-act="download"]').hidden = !state.downloadBase64;
      }

      function scan() {
        if (state.busy) return;
        state.busy = "scan"; state.error = ""; state.result = null; render();
        api(API + "/scan?root=" + encodeURIComponent(state.root))
          .then((data) => {
            state.rows = data.sessions || [];
            if (!state.selected || !state.rows.some((s) => s.id === state.selected)) {
              state.selected = state.rows[0]?.id || "";
            }
            if (data.error) state.error = data.error;
          })
          .catch((e) => { state.error = T("reqFail", { msg: e.message }); })
          .finally(() => { state.busy = ""; render(); });
      }
      function run(kind) {
        if (state.busy) return;
        if (!state.selected) return toast(T("toast.pickFirst"));
        const apply = kind === "apply";
        if (apply && !window.confirm(T("confirm.apply"))) return;
        state.busy = kind; state.error = ""; render();
        const path = kind === "inspect" ? API + "/inspect" : API + "/repair";
        const opts = kind === "inspect"
          ? { headers: {} }
          : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: state.selected, root: state.root, apply }) };
        const url = kind === "inspect"
          ? path + "?root=" + encodeURIComponent(state.root) + "&id=" + encodeURIComponent(state.selected)
          : path;
        api(url, opts)
          .then((data) => {
            state.result = data;
            if (kind === "inspect" && data.rejectedCount === 0) toast(T("ok"));
            if (data.backup) state.result = data;
          })
          .catch((e) => { state.error = T("reqFail", { msg: e.message }); })
          .finally(() => { state.busy = ""; render(); });
      }
      function runPaste() {
        if (state.busy) return;
        const content = textarea.value.trim();
        if (!content) return toast(T("toast.pasteFirst"));
        state.busy = "paste"; state.error = ""; state.downloadBase64 = ""; render();
        api(API + "/repair", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ source: "paste", content, apply: false }),
        })
          .then((data) => {
            state.result = data;
            state.downloadBase64 = data.repairedBase64 || ""; // kept in JS only
          })
          .catch((e) => { state.error = T("reqFail", { msg: e.message }); })
          .finally(() => { state.busy = ""; render(); });
      }
      function download() {
        if (!state.downloadBase64) return;
        const bin = atob(state.downloadBase64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = "session.repaired.v4.jsonl.zstd";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
      shell.addEventListener("click", (event) => {
        const act = event.target?.closest?.("[data-act]")?.getAttribute("data-act");
        if (!act) {
          const row = event.target?.closest?.("li[data-id]");
          if (row) { state.selected = row.dataset.id; state.result = null; state.error = ""; render(); }
          return;
        }
        if (act === "tab-disk" || act === "tab-paste") {
          state.tab = act === "tab-paste" ? "paste" : "disk";
          state.error = ""; state.result = null; render();
          if (state.tab === "disk" && state.rows.length === 0) scan();
        } else if (act === "scan") scan();
        else if (act === "inspect" || act === "preview" || act === "apply") run(act);
        else if (act === "paste-preview") runPaste();
        else if (act === "download") download();
        else if (act === "back" && typeof state.onBack === "function") state.onBack();
      });
      shell.addEventListener("input", (event) => {
        if (event.target?.getAttribute?.("data-role") === "root") state.root = event.target.value;
      });
      return {
        shell,
        render,
        setBack(fn) { state.onBack = fn; },
        activate() { render(); if (state.tab === "disk" && state.rows.length === 0 && !state.busy) scan(); },
        attach(host) { if (shell.parentElement !== host) host.replaceChildren(shell); render(); },
        detach() { shell.remove(); },
        dispose() { shell.remove(); },
      };
    }

    function mountNative(ctx, panel, require) {
      const slots = serviceOf(ctx, "slots");
      if (!slots || typeof slots.inject !== "function" || typeof slots.register !== "function" || typeof require !== "function") return null;
      let React;
      try { React = require("react"); } catch { return null; }
      if (!React || typeof React.createElement !== "function") return null;
      const h = React.createElement;
      const Glyph = () => h("svg", { viewBox: "0 0 16 16", width: 16, height: 16, fill: "none", stroke: "currentColor", strokeWidth: 1.3, "aria-hidden": "true", "data-dsh-panel-entry": PANEL_ID },
        h("path", { d: "M8 1.6 2.4 4v4.4c0 3.1 2.4 5 5.6 6 3.2-1 5.6-2.9 5.6-6V4z" }),
        h("path", { d: "M8 5v3.4M6.3 6.7h3.4" }));
      const Page = () => {
        const hostRef = React.useRef(null);
        React.useEffect(() => {
          const host = hostRef.current;
          if (!host) return undefined;
          panel.attach(host);
          panel.activate();
          return () => panel.detach();
        }, []);
        return h("div", { className: "bd-native", ref: hostRef });
      };
      const disposers = [];
      const seat = (name, options, component) => {
        try { disposers.push(slots.inject(name, () => slots.register(options, component))); }
        catch (error) { console.warn("[dsh-bi-session-doctor] seat " + name + " refused:", error); }
      };
      seat("sidebar.panellist", { name: "sidebar.panellist", id: PANEL_ID, order: -9, label: () => T("sidebar.aria") }, Glyph);
      seat("main", { name: "main", key: PANEL_ID, inject: () => ({}) }, Page);
      panel.setBack(() => {
        const layout = serviceOf(ctx, "layout");
        if (layout && typeof layout.selectPanel === "function") {
          try { layout.selectPanel(null); } catch { /* ignore */ }
        }
      });
      const onOpen = () => {
        const layout = serviceOf(ctx, "layout");
        if (layout && typeof layout.selectPanel === "function") {
          try { layout.selectPanel(PANEL_ID); } catch { /* ignore */ }
        }
      };
      document.addEventListener(EVENT, onOpen);
      disposers.push(() => document.removeEventListener(EVENT, onOpen));
      return () => disposers.forEach((d) => { try { d(); } catch { /* ignore */ } });
    }

    function mountOverlay(panel) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute("aria-label", T("sidebar.aria"));
      btn.setAttribute("title", T("sidebar.title"));
      btn.style.cssText = "position:fixed;z-index:80;right:12px;bottom:12px;padding:8px;border-radius:50%;border:1px solid var(--dsw-alias-border-l3,#888);background:var(--dsw-alias-bg-elevated,#222);color:var(--dsw-alias-label-primary,#fff);cursor:pointer";
      btn.textContent = "+";
      const overlay = document.createElement("div");
      overlay.style.cssText = "position:fixed;inset:48px 12px 60px;z-index:79;background:var(--dsw-alias-bg-base,#111);border:1px solid var(--dsw-alias-border-l3,#555);border-radius:var(--dsw-radius-md,10px);overflow:auto;display:none";
      overlay.appendChild(panel.shell);
      document.body.appendChild(btn);
      document.body.appendChild(overlay);
      let open = false;
      btn.addEventListener("click", () => {
        open = !open;
        overlay.style.display = open ? "block" : "none";
        if (open) panel.activate();
      });
      return () => { btn.remove(); overlay.remove(); };
    }

    function apply(ctx) {
      try {
        const panel = createPanel();
        const disposers = [];
        if (ctx?.locale?.getLocale && ctx?.locale?.subscribe) {
          const pick = (v) => (String(v ?? "").split("-")[0].toLowerCase() === "en" ? "en" : "zh");
          localeId = pick(ctx.locale.getLocale().active);
          const unsub = ctx.locale.subscribe(() => { localeId = pick(ctx.locale.getLocale().active); panel.render(); });
          if (typeof unsub === "function") disposers.push(unsub);
        }
        ensureCss();
        const native = mountNative(ctx, panel, require);
        if (native) disposers.push(native);
        else disposers.push(mountOverlay(panel));
        ctx?.effect?.(() => () => {
          panel.dispose();
          disposers.forEach((d) => { try { d(); } catch { /* ignore */ } });
        }, "bi-session-doctor: ui");
      } catch (error) {
        console.warn("[dsh-bi-session-doctor] mount failed:", error);
      }
    }
    return { name: "bi-session-doctor", inject: ["locale"], apply };
  },
});
