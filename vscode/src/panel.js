// panel.js — the TermNest Webview: colored project/shell tiles + a real
// multi-field add/edit form (things the tree view can't do). Communicates with
// the extension host via postMessage.

const vscode = require("vscode");

let current = null; // single panel instance

function hexToRgba(hex, a) {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex || "").trim());
  if (!m) return `rgba(136,150,164,${a})`;
  const n = parseInt(m[1], 16);
  return `rgba(${(n>>16)&255},${(n>>8)&255},${n&255},${a})`;
}

function html(layout, nonce) {
  const projects = layout.projects || [];

  // Dashboard: every project's quick-action buttons in one grid. A button with
  // `status: true` is run on refresh and its output shown as the card's badge.
  const dashBody = projects.map(p => {
    const btns = Array.isArray(p.buttons) ? p.buttons : [];
    const chips = btns.length ? btns.map((b, i) => {
      const label = (b.label || b.icon || "run");
      const c = b.color || p.color || "#8896a4";
      return `<button class="dbtn" data-act="run-button" data-pid="${p.id}" data-bi="${i}"
                style="border-color:${hexToRgba(c,0.6)}"
                title="${escapeAttr(b.command || "")}">${escapeHtml((b.icon ? b.icon + " " : "") + label)}</button>`;
    }).join("") : `<div class="dempty">no buttons defined</div>`;
    const dot = p.color || "#8896a4";
    return `
      <div class="dcard" data-pid="${p.id}">
        <div class="dcard-head">
          <span class="ddot" style="background:${dot}"></span>
          <span class="dname">${escapeHtml(p.name || p.id)}</span>
          <span class="dstatus" data-role="status" data-pid="${p.id}">—</span>
        </div>
        <div class="dcard-body">${chips}</div>
      </div>`;
  }).join("");

  const body = projects.map(p => {
    const shells = (p.shells || []).map(s => {
      const c = s.color || p.color || "#8896a4";
      return `
        <div class="shell" draggable="true" style="background:${hexToRgba(c,0.20)};border-color:${hexToRgba(c,0.55)}"
             data-pid="${p.id}" data-sid="${s.id}" title="${escapeAttr(shellHover(s))}">
          <div class="shell-head">
            <span class="grip" title="drag to reorder">⋮⋮</span>
            <span class="sname">${escapeHtml(s.name)}</span>
            <span class="badge">${escapeHtml(shellLabel(s.shell))}</span>
            <button class="run" data-act="open" data-pid="${p.id}" data-sid="${s.id}" title="open terminal">▶ run</button>
          </div>
          <div class="shell-actions">
            <button class="mini" data-act="tab-up" data-pid="${p.id}" data-sid="${s.id}" title="move left">←</button>
            <button class="mini" data-act="tab-down" data-pid="${p.id}" data-sid="${s.id}" title="move right">→</button>
            <button class="mini" data-act="tab-move" data-pid="${p.id}" data-sid="${s.id}" title="move to another project">⇄</button>
            <button class="mini" data-act="edit-shell" data-pid="${p.id}" data-sid="${s.id}" title="edit">✎</button>
            <button class="mini" data-act="del-shell" data-pid="${p.id}" data-sid="${s.id}" title="delete">×</button>
          </div>
        </div>`;
    }).join("");
    return `
      <section class="project" draggable="true" data-pid="${p.id}" style="border-left:4px solid ${p.color || "#8896a4"}">
        <div class="phead" title="${escapeAttr(p.desc ? p.name + " — " + p.desc : p.name)}">
          <span class="grip" title="drag to reorder project">⋮⋮</span>
          <span class="pdot" style="background:${p.color || "#8896a4"}"></span>
          <span class="pname">${escapeHtml(p.name)}</span>
          ${p.desc ? `<span class="pinfo" title="${escapeAttr(p.desc)}">ⓘ</span>` : ""}
          <span class="ptools">
            <button class="mini" data-act="proj-up" data-pid="${p.id}" title="move project up">↑</button>
            <button class="mini" data-act="proj-down" data-pid="${p.id}" title="move project down">↓</button>
            <button class="mini" data-act="add-shell" data-pid="${p.id}" title="add shell">+ shell</button>
            <button class="mini" data-act="edit-project" data-pid="${p.id}" title="edit project">✎</button>
            <button class="mini" data-act="del-project" data-pid="${p.id}" title="delete project">×</button>
          </span>
        </div>
        <div class="shells" data-pid="${p.id}">${shells || '<div class="empty">no shells yet</div>'}</div>
      </section>`;
  }).join("");

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy"
      content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>
  body{font-family:var(--vscode-font-family);color:var(--vscode-foreground);
       background:var(--vscode-editor-background);padding:12px;font-size:13px;}
  .topbar{display:flex;gap:8px;align-items:center;margin-bottom:14px;}
  .topbar button{background:var(--vscode-button-background);color:var(--vscode-button-foreground);
     border:none;border-radius:6px;padding:6px 12px;cursor:pointer;font-size:12px;}
  .topbar button:hover{background:var(--vscode-button-hoverBackground);}
  .topbar .ver{margin-left:auto;font-size:11px;color:var(--vscode-descriptionForeground);
     font-family:var(--vscode-editor-font-family);}
  .project{margin-bottom:16px;padding:8px 10px;border-radius:8px;
     background:var(--vscode-editorWidget-background);}
  .phead{display:flex;align-items:center;gap:8px;margin-bottom:8px;}
  .pdot{width:11px;height:11px;border-radius:50%;flex-shrink:0;}
  .pname{font-weight:700;font-size:14px;}
  .pinfo{cursor:help;color:var(--vscode-descriptionForeground);font-size:13px;opacity:.7;}
  .pinfo:hover{opacity:1;}
  .ptools{margin-left:auto;display:flex;gap:4px;}
  .shells{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:8px;}
  .shell{border:1px solid;border-radius:8px;padding:8px 10px;cursor:default;display:flex;flex-direction:column;gap:6px;}
  .shell-head{display:flex;align-items:center;gap:6px;}
  .sname{font-weight:600;font-family:var(--vscode-editor-font-family);}
  .badge{font-size:10px;padding:1px 6px;border-radius:10px;
     background:var(--vscode-badge-background);color:var(--vscode-badge-foreground);}
  .run{margin-left:auto;background:var(--vscode-button-background);color:var(--vscode-button-foreground);
     border:none;border-radius:6px;padding:3px 10px;cursor:pointer;font-size:11px;white-space:nowrap;}
  .run:hover{background:var(--vscode-button-hoverBackground);}
  .shell-actions{display:flex;gap:3px;justify-content:flex-end;
     border-top:1px solid var(--vscode-widget-border,rgba(128,128,128,.2));padding-top:5px;}
  .scwd,.scmd{font-family:var(--vscode-editor-font-family);font-size:11px;margin-top:4px;
     color:var(--vscode-descriptionForeground);word-break:break-all;}
  .scmd{color:var(--vscode-foreground);}
  .sdesc{font-size:11px;margin-top:5px;font-style:italic;color:var(--vscode-descriptionForeground);}
  .empty{color:var(--vscode-descriptionForeground);font-style:italic;padding:6px;}
  .mini{background:transparent;border:none;color:var(--vscode-foreground);opacity:.55;
     cursor:pointer;border-radius:4px;padding:1px 6px;font-size:12px;}
  .mini:hover{opacity:1;background:var(--vscode-toolbar-hoverBackground);}
  .grip{cursor:grab;opacity:.35;font-size:11px;letter-spacing:-2px;user-select:none;}
  .grip:hover{opacity:.7;}
  .shell.dragging,.project.dragging{opacity:.45;}
  .shell.dragover{outline:2px dashed var(--vscode-focusBorder);outline-offset:1px;}
  .shells.dragover{outline:2px dashed var(--vscode-focusBorder);outline-offset:2px;border-radius:8px;}
  .project.dragover{outline:2px dashed var(--vscode-focusBorder);outline-offset:2px;border-radius:8px;}

  /* form overlay */
  #overlay{position:fixed;inset:0;background:rgba(0,0,0,.45);display:none;
     align-items:center;justify-content:center;}
  #overlay.on{display:flex;}
  #form{background:var(--vscode-editorWidget-background);border:1px solid var(--vscode-widget-border);
     border-radius:10px;padding:18px;width:420px;max-width:92vw;max-height:88vh;overflow:auto;}
  #form h3{margin:0 0 12px;font-size:15px;}
  #form label{display:block;font-size:11px;color:var(--vscode-descriptionForeground);margin:10px 0 3px;}
  #form input,#form select,#form textarea{width:100%;box-sizing:border-box;
     background:var(--vscode-input-background);color:var(--vscode-input-foreground);
     border:1px solid var(--vscode-input-border,transparent);border-radius:6px;padding:6px 8px;
     font-family:var(--vscode-font-family);font-size:13px;}
  #form textarea{resize:vertical;min-height:52px;}
  .colorrow{display:flex;align-items:center;gap:8px;}
  .colorrow input[type=color]{width:34px;height:30px;padding:0;border-radius:6px;cursor:pointer;}
  .swatches{display:flex;gap:6px;margin-top:6px;flex-wrap:wrap;}
  .sw{width:18px;height:18px;border-radius:50%;cursor:pointer;border:1px solid var(--vscode-widget-border);}
  .formbtns{display:flex;justify-content:flex-end;gap:8px;margin-top:16px;}
  .formbtns button{border:none;border-radius:6px;padding:6px 14px;cursor:pointer;font-size:12px;}
  #cancelBtn{background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground);}
  #saveBtn{background:var(--vscode-button-background);color:var(--vscode-button-foreground);}
  /* --- dashboard --- */
  [hidden]{display:none !important;}
  .autolbl{font-size:11px;color:var(--vscode-descriptionForeground);margin-left:6px;cursor:pointer;}
  #dashCtl{display:inline-flex;align-items:center;gap:4px;}
  #dash{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:12px;align-content:start;}
  .dcard{border:1px solid var(--vscode-panel-border);border-radius:8px;
    background:var(--vscode-editorWidget-background);overflow:hidden;}
  .dcard-head{display:flex;align-items:center;gap:8px;padding:8px 10px;
    border-bottom:1px solid var(--vscode-panel-border);}
  .ddot{width:9px;height:9px;border-radius:50%;flex-shrink:0;}
  .dname{font-weight:600;font-size:12px;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
  .dstatus{font-family:var(--vscode-editor-font-family);font-size:10px;padding:2px 6px;border-radius:4px;
    background:var(--vscode-badge-background);color:var(--vscode-badge-foreground);white-space:nowrap;}
  .dstatus.ok{background:rgba(47,168,90,.2);color:#3fb96a;}
  .dstatus.warn{background:rgba(216,90,48,.2);color:#e07a50;}
  .dcard-body{padding:9px 10px;display:flex;flex-wrap:wrap;gap:6px;}
  .dbtn{font-family:var(--vscode-editor-font-family);font-size:11px;padding:3px 8px;border-radius:5px;
    cursor:pointer;border:1px solid var(--vscode-panel-border);
    background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground);}
  .dbtn:hover{background:var(--vscode-button-secondaryHoverBackground);}
  .dempty{font-size:11px;color:var(--vscode-descriptionForeground);font-style:italic;}
</style></head>
<body>
  <div class="topbar">
    <button data-act="toggle-dash" id="dashBtn">▦ Dashboard</button>
    <button data-act="add-project">+ Add project</button>
    <button data-act="inventory">Inventory</button>
    <button data-act="edit-yaml">Edit layout.yaml</button>
    <button data-act="refresh">Refresh</button>
    <span id="dashCtl" hidden>
      <button data-act="refresh-status" title="re-run status checks">↻ Refresh status</button>
      <label class="autolbl"><input type="checkbox" id="autoChk"> auto 15s</label>
    </span>
    <span class="ver" title="TermNest extension version">TermNest v${escapeHtml(layout._version || "?")}</span>
  </div>
  <div id="list">${body || '<div class="empty">No projects yet — click “+ Add project”.</div>'}</div>
  <div id="dash" hidden>${dashBody}</div>

  <div id="overlay"><div id="form"></div></div>

<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  const PRESETS = ["#00BFA5","#2FA85A","#378ADD","#7F77DD","#EF9F27","#D85A30","#D4537E","#8896a4"];

  document.body.addEventListener("click", (e) => {
    const b = e.target.closest("[data-act]");
    if (!b) return;
    // --- dashboard ---
    if (b.dataset.act === "toggle-dash") {
      const dash = document.getElementById("dash");
      const list = document.getElementById("list");
      const on = dash.hidden;                 // about to turn on
      dash.hidden = !on; list.hidden = on;
      document.getElementById("dashCtl").hidden = !on;
      b.textContent = on ? "▤ Board" : "▦ Dashboard";
      if (on) vscode.postMessage({ type: "refresh-status" });
      return;
    }
    if (b.dataset.act === "refresh-status") { vscode.postMessage({ type: "refresh-status" }); return; }
    if (b.dataset.act === "run-button") {
      vscode.postMessage({ type: "run-button", pid: b.dataset.pid, bi: +b.dataset.bi });
      return;
    }
    const act = b.dataset.act, pid = b.dataset.pid, sid = b.dataset.sid;
    if (act === "add-project") return openForm("project", null);
    if (act === "edit-project") return vscode.postMessage({ type:"get", kind:"project", pid });
    if (act === "del-project") return vscode.postMessage({ type:"del", kind:"project", pid });
    if (act === "add-shell") return openForm("shell", { pid });
    if (act === "edit-shell") return vscode.postMessage({ type:"get", kind:"shell", pid, sid });
    if (act === "del-shell") return vscode.postMessage({ type:"del", kind:"shell", pid, sid });
    if (act === "open") return vscode.postMessage({ type:"open", pid, sid });
    if (act === "proj-up") return vscode.postMessage({ type:"move-project", pid, dir:"up" });
    if (act === "proj-down") return vscode.postMessage({ type:"move-project", pid, dir:"down" });
    if (act === "tab-up") return vscode.postMessage({ type:"move-tab", pid, sid, dir:"up" });
    if (act === "tab-down") return vscode.postMessage({ type:"move-tab", pid, sid, dir:"down" });
    if (act === "tab-move") return vscode.postMessage({ type:"move-tab-pick", pid, sid });
    if (act === "inventory") return vscode.postMessage({ type:"inventory" });
    if (act === "edit-yaml") return vscode.postMessage({ type:"edit-yaml" });
    if (act === "refresh") return vscode.postMessage({ type:"refresh" });
  });

  // ---- drag & drop ----
  let dragKind = null, dragPid = null, dragSid = null;
  document.body.addEventListener("dragstart", (e) => {
    const shell = e.target.closest(".shell");
    const proj = e.target.closest(".project");
    if (shell) { dragKind="tab"; dragPid=shell.dataset.pid; dragSid=shell.dataset.sid; shell.classList.add("dragging"); e.dataTransfer.effectAllowed="move"; }
    else if (proj) { dragKind="project"; dragPid=proj.dataset.pid; proj.classList.add("dragging"); e.dataTransfer.effectAllowed="move"; }
  });
  document.body.addEventListener("dragend", (e) => {
    document.querySelectorAll(".dragging,.dragover").forEach(el=>el.classList.remove("dragging","dragover"));
    dragKind=null;
  });
  document.body.addEventListener("dragover", (e) => {
    if (!dragKind) return;
    e.preventDefault();
    e.dataTransfer.dropEffect="move";
    const shell = e.target.closest(".shell");
    const shells = e.target.closest(".shells");
    const proj = e.target.closest(".project");
    document.querySelectorAll(".dragover").forEach(el=>el.classList.remove("dragover"));
    if (dragKind==="tab" && shell) shell.classList.add("dragover");
    else if (dragKind==="tab" && shells) shells.classList.add("dragover");
    else if (dragKind==="project" && proj) proj.classList.add("dragover");
  });
  document.body.addEventListener("drop", (e) => {
    if (!dragKind) return;
    e.preventDefault();
    if (dragKind==="project") {
      const proj = e.target.closest(".project");
      if (proj && proj.dataset.pid !== dragPid) {
        const toIndex = [...document.querySelectorAll(".project")].findIndex(x=>x.dataset.pid===proj.dataset.pid);
        vscode.postMessage({ type:"move-project", pid:dragPid, toIndex });
      }
    } else if (dragKind==="tab") {
      const targetShell = e.target.closest(".shell");
      const targetShells = e.target.closest(".shells");
      const toPid = (targetShells || targetShell || {}).dataset ? (targetShells?.dataset.pid || targetShell?.dataset.pid) : null;
      if (!toPid) return;
      // compute drop index within the destination project's shells
      const container = document.querySelector('.shells[data-pid="'+toPid+'"]');
      let toIndex = null;
      if (targetShell && container) {
        const sibs = [...container.querySelectorAll(".shell")];
        toIndex = sibs.findIndex(x=>x.dataset.sid===targetShell.dataset.sid);
      }
      vscode.postMessage({ type:"move-tab", pid:dragPid, sid:dragSid,
        toPid: (toPid!==dragPid?toPid:undefined),
        toIndex: (toIndex!=null?toIndex:undefined),
        dir: undefined });
    }
    dragKind=null;
  });

  // host sends back an entity to edit
  window.addEventListener("message", (ev) => {
    const m = ev.data;
    if (m.type === "edit") openForm(m.kind, m.data);
    if (m.type === "status") {
      const el = document.querySelector('[data-role="status"][data-pid="' + m.pid + '"]');
      if (el) { el.textContent = m.text; el.className = "dstatus " + (m.cls || ""); }
    }
  });

  // auto-refresh the dashboard's status badges
  let autoTimer = null;
  const autoChk = document.getElementById("autoChk");
  if (autoChk) autoChk.onchange = () => {
    if (autoTimer) { clearInterval(autoTimer); autoTimer = null; }
    if (autoChk.checked) autoTimer = setInterval(() => {
      if (!document.getElementById("dash").hidden) vscode.postMessage({ type: "refresh-status" });
    }, 15000);
  };

  function field(label, id, val, type) {
    val = val == null ? "" : String(val).replace(/"/g,"&quot;");
    if (type === "textarea") return \`<label>\${label}</label><textarea id="\${id}">\${val}</textarea>\`;
    return \`<label>\${label}</label><input id="\${id}" value="\${val}">\`;
  }
  function shellSelect(val){
    const opts=[["ps5","PowerShell 5"],["ps7","PowerShell 7"],["cmd","Command Prompt"],["wsl","Ubuntu / WSL"],["gitbash","Git Bash"],["custom","Custom"]];
    // normalize legacy values so the right option is preselected
    if(val==="powershell") val="ps5"; if(val==="pwsh") val="ps7";
    return '<label>Shell</label><select id="f_shell">'+opts.map(o=>
      '<option value="'+o[0]+'"'+(o[0]===val?' selected':'')+'>'+o[1]+'</option>').join('')+'</select>';
  }
  function colorField(val){
    val = val || "#7D3C98";
    return '<label>Accent color</label><div class="colorrow">'+
      '<input type="color" id="f_color_c" value="'+val+'">'+
      '<input type="text" id="f_color" value="'+val+'" style="flex:1"></div>'+
      '<div class="swatches">'+PRESETS.map(h=>'<div class="sw" style="background:'+h+'" data-hex="'+h+'"></div>').join('')+'</div>';
  }

  let ctx = null;
  function openForm(kind, data){
    ctx = { kind, data: data || {} };
    const f = document.getElementById("form");
    if (kind === "project"){
      f.innerHTML = "<h3>"+(data && data.id?"Edit project":"Add project")+"</h3>"+
        field("Project name","f_name",data&&data.name)+
        field("What is this project? (hover text)","f_desc",data&&data.desc,"textarea")+
        colorField(data&&data.color)+formButtons();
    } else {
      f.innerHTML = "<h3>"+(data && data.id?"Edit shell":"Add shell")+"</h3>"+
        field("Tab name","f_name",data&&data.name)+
        shellSelect((data&&data.shell)||"powershell")+
        field("Folder (cwd) — optional","f_cwd",data&&data.cwd)+
        field("Command to pre-type — optional","f_hint",data&&(data.hint||data.command))+
        field("What does this tab do? (hover text)","f_desc",data&&data.desc,"textarea")+
        colorField((data&&data.color)||"#7D3C98")+formButtons();
    }
    wireColor();
    document.getElementById("overlay").classList.add("on");
    const first = f.querySelector("input"); if (first) first.focus();
  }
  function formButtons(){ return '<div class="formbtns"><button id="cancelBtn">Cancel</button><button id="saveBtn">Save</button></div>'; }
  function wireColor(){
    const t=document.getElementById("f_color"), c=document.getElementById("f_color_c");
    if(c&&t){ c.oninput=()=>t.value=c.value; t.oninput=()=>{ if(/^#[0-9a-fA-F]{6}$/.test(t.value)) c.value=t.value; }; }
    document.querySelectorAll(".sw").forEach(s=>s.onclick=()=>{ t.value=s.dataset.hex; c.value=s.dataset.hex; });
    document.getElementById("cancelBtn").onclick=closeForm;
    document.getElementById("saveBtn").onclick=submitForm;
  }
  function closeForm(){ document.getElementById("overlay").classList.remove("on"); ctx=null; }
  function val(id){ const e=document.getElementById(id); return e?e.value.trim():""; }
  function submitForm(){
    if(!ctx) return;
    const out={ kind:ctx.kind, orig:ctx.data };
    if(ctx.kind==="project"){ out.name=val("f_name"); out.desc=val("f_desc"); out.color=val("f_color"); }
    else { out.name=val("f_name"); out.shell=val("f_shell"); out.cwd=val("f_cwd");
           out.hint=val("f_hint"); out.desc=val("f_desc"); out.color=val("f_color"); }
    if(!out.name){ return; }
    vscode.postMessage({ type:"save", payload: out });
    closeForm();
  }
  document.addEventListener("keydown",(e)=>{ if(e.key==="Escape") closeForm(); });
</script>
</body></html>`;
}

function escapeHtml(s){ return String(s==null?"":s).replace(/[&<>]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;"}[c])); }
function escapeAttr(s){ return String(s==null?"":s).replace(/"/g,"&quot;"); }
function shellLabel(s){
  switch(s){
    case "ps5": case "powershell": return "ps5";
    case "ps7": case "pwsh": return "ps7";
    case "cmd": return "cmd";
    case "wsl": return "wsl";
    default: return s || "ps5";
  }
}
function shellHover(s){
  const parts = [];
  if (s.desc) parts.push(s.desc);
  if (s.cwd) parts.push("cwd: " + s.cwd);
  const cmd = s.hint || s.command;
  if (cmd) parts.push("cmd: " + cmd);
  return parts.join("\n") || s.name;
}
function nonceStr(){ let t=""; const c="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"; for(let i=0;i<32;i++) t+=c[Math.floor(Math.random()*c.length)]; return t; }

function open(context, provider, handlers) {
  if (current) {
    current.reveal(vscode.ViewColumn.Active);
    refresh(provider);
    return;
  }
  const panel = vscode.window.createWebviewPanel(
    "termnestPanel", "TermNest", vscode.ViewColumn.Active,
    { enableScripts: true, retainContextWhenHidden: true });
  current = panel;
  panel.onDidDispose(() => { current = null; });
  panel.webview.onDidReceiveMessage(m => handlers(m, panel));
  refresh(provider);
}

function refresh(provider) {
  if (!current) return;
  current.webview.html = html(provider.layout, nonceStr());
}

// Push a status badge into the dashboard (pid -> text + colour class).
function postStatus(pid, text, cls) {
  if (current) current.webview.postMessage({ type: "status", pid, text, cls });
}

function postEdit(kind, data) {
  if (current) current.webview.postMessage({ type: "edit", kind, data });
}

module.exports = { open, refresh, postEdit, postStatus };
