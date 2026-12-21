/*
 * Embeddable customer chat widget.
 * Drop into any storefront (e.g. a Shopify theme's theme.liquid) with:
 *   <script src="https://<host>/widget.js" data-supabase-url="..." data-key="..." data-store="Store name" defer></script>
 * Optional: data-label="Ask the AI advisor" (button text), data-open="desktop" (start open on wide screens).
 * The page can also call window.SpaAdvisor.open() or window.SpaAdvisor.ask("...").
 * Renders inside a shadow root so the host page's CSS can't break it.
 */
(() => {
  const me = document.currentScript;
  const cfg = window.SPA_CONFIG || {};
  const URL_ = me?.dataset.supabaseUrl || cfg.supabaseUrl;
  const KEY = me?.dataset.key || cfg.publishableKey;
  const STORE = me?.dataset.store || "our boutique";
  const LABEL = me?.dataset.label || "Ask the AI advisor";
  const SESSION = (crypto.randomUUID?.() || String(Math.random())).slice(0, 18);
  const history = [];

  const host = document.createElement("div");
  host.style.cssText = "position:fixed;right:20px;bottom:20px;z-index:2147483000";
  document.body.appendChild(host);
  const root = host.attachShadow({ mode: "open" });

  root.innerHTML = `
  <style>
    :host { all: initial; }
    * { box-sizing: border-box; font-family: "Inter", system-ui, -apple-system, sans-serif; }
    .fab { height:54px;padding:0 20px 0 16px;border-radius:999px;border:none;font-size:15px;font-weight:600;white-space:nowrap;margin-left:auto;cursor:pointer;background:#2f4a3e;color:#fff;
      box-shadow:0 8px 24px rgba(30,40,35,.25);display:flex;align-items:center;gap:10px;transition:transform .15s }
    .fab:hover { transform: scale(1.05) }
    .panel { position:absolute;right:0;bottom:68px;width:min(380px,calc(100vw - 32px));height:min(600px,calc(100vh - 110px));
      background:#fbfaf7;border-radius:18px;box-shadow:0 18px 50px rgba(30,40,35,.22);display:none;flex-direction:column;overflow:hidden;
      border:1px solid #e6e1d8 }
    .panel.open { display:flex }
    header { padding:16px 18px;background:#2f4a3e;color:#f4f1ea }
    header b { font-family:"Fraunces",Georgia,serif;font-weight:500;font-size:17px;display:block }
    header span { font-size:12px;opacity:.8 }
    .log { flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:10px }
    .msg { max-width:88%;padding:10px 13px;border-radius:14px;font-size:14px;line-height:1.45;white-space:pre-wrap;color:#24302a }
    .bot { background:#fff;border:1px solid #ebe6dc;align-self:flex-start;border-bottom-left-radius:4px }
    .user { background:#2f4a3e;color:#fff;align-self:flex-end;border-bottom-right-radius:4px }
    .cards { display:flex;flex-direction:column;gap:6px;align-self:stretch }
    .card { display:flex;justify-content:space-between;gap:10px;align-items:center;background:#fff;border:1px solid #ebe6dc;
      border-radius:12px;padding:9px 12px;text-decoration:none;color:#24302a }
    .card:hover { border-color:#2f4a3e }
    .card small { display:block;color:#7a756b;font-size:11px;text-transform:uppercase;letter-spacing:.04em }
    .card .n { font-size:13px;font-weight:600 }
    .card .p { font-size:13px;white-space:nowrap;color:#2f4a3e;font-weight:600 }
    .oos { color:#a0522d;font-size:11px }
    .chips { display:flex;flex-wrap:wrap;gap:6px }
    .chip { border:1px solid #cfd8d2;background:#fff;color:#2f4a3e;border-radius:999px;padding:6px 11px;font-size:12px;cursor:pointer }
    .chip:hover { background:#eef3ef }
    form { display:flex;gap:8px;padding:12px;border-top:1px solid #ebe6dc;background:#fff }
    input { flex:1;border:1px solid #ddd6ca;border-radius:999px;padding:10px 14px;font-size:14px;outline:none;color:#24302a;background:#fff }
    input:focus { border-color:#2f4a3e }
    button.send { border:none;background:#2f4a3e;color:#fff;border-radius:999px;padding:0 16px;font-size:14px;cursor:pointer }
    button.send:disabled { opacity:.5 }
    .typing { color:#7a756b;font-size:13px;font-style:italic }
    .foot { font-size:10.5px;color:#9a948a;text-align:center;padding:0 12px 8px;background:#fff }
  </style>
  <div class="panel" part="panel">
    <header><b>Product advisor</b><span>Ask about skincare, makeup, body or foot care</span></header>
    <div class="log"></div>
    <form><input placeholder="e.g. a gentle cleanser for dry skin" aria-label="Message"/><button class="send">Send</button></form>
    <div class="foot">AI suggestions from the product catalogue. Not medical advice.</div>
  </div>
  <button class="fab" aria-expanded="false">
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg><span class="lbl"></span>
  </button>`;

  const $ = (s) => root.querySelector(s);
  const panel = $(".panel"), log = $(".log"), form = $("form"), input = $("input"), send = $(".send");

  const add = (cls, text) => {
    const d = document.createElement("div");
    d.className = `msg ${cls}`;
    d.textContent = text;
    log.appendChild(d);
    log.scrollTop = log.scrollHeight;
    return d;
  };

  const cards = (products) => {
    if (!products?.length) return;
    const wrap = document.createElement("div");
    wrap.className = "cards";
    for (const p of products) {
      const a = document.createElement(p.url ? "a" : "div");
      a.className = "card";
      if (p.url) { a.href = p.url; a.target = "_blank"; a.rel = "noopener"; }
      a.innerHTML = `<div><small></small><div class="n"></div>${p.in_stock === false ? '<div class="oos">Out of stock</div>' : ""}</div><div class="p"></div>`;
      a.querySelector("small").textContent = p.brand || "";
      a.querySelector(".n").textContent = p.name;
      a.querySelector(".p").textContent = p.price != null ? `$${Number(p.price).toFixed(2)}` : "";
      wrap.appendChild(a);
    }
    log.appendChild(wrap);
    log.scrollTop = log.scrollHeight;
  };

  async function ask(text) {
    history.push({ role: "user", content: text });
    add("user", text);
    const t = add("bot typing", "Looking through the shelves…");
    send.disabled = true;
    try {
      const r = await fetch(`${URL_}/functions/v1/chat`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${KEY}`, apikey: KEY },
        body: JSON.stringify({ bot: "customer", messages: history, session_id: SESSION }),
      });
      const j = await r.json();
      t.remove();
      if (!r.ok) throw new Error(j.error || r.status);
      history.push({ role: "assistant", content: j.answer });
      add("bot", j.answer);
      cards(j.products);
    } catch (e) {
      t.remove();
      history.pop();
      add("bot", "Sorry, something went wrong on my end. Please try again in a moment.");
    } finally {
      send.disabled = false;
      input.focus();
    }
  }

  function greet() {
    add("bot", `Hi! I can help you find the right product at ${STORE}. What are you shopping for today?`);
    const chips = document.createElement("div");
    chips.className = "chips";
    ["My skin is dry and flaky", "Something for redness", "A sunscreen under $50", "Gift idea for a foot-care lover"].forEach((q) => {
      const c = document.createElement("button");
      c.className = "chip"; c.type = "button"; c.textContent = q;
      c.onclick = () => { chips.remove(); ask(q); };
      chips.appendChild(c);
    });
    log.appendChild(chips);
  }

  function setOpen(open, focus = true) {
    panel.classList.toggle("open", open);
    $(".fab").setAttribute("aria-expanded", String(open));
    $(".lbl").textContent = open ? "Close" : LABEL;
    if (!open) return;
    if (!log.children.length) greet();
    if (focus) input.focus();
  }
  $(".fab").onclick = () => setOpen(!panel.classList.contains("open"));
  $(".lbl").textContent = LABEL;

  window.SpaAdvisor = {
    open: () => setOpen(true),
    ask: (text) => {
      setOpen(true);
      if (!text || send.disabled) return;
      root.querySelector(".chips")?.remove();
      ask(text);
    },
  };
  // Start open on wide screens only: on a phone the panel would cover the page.
  if (me?.dataset.open === "desktop" && matchMedia("(min-width: 1000px)").matches) setOpen(true, false);
  form.onsubmit = (e) => {
    e.preventDefault();
    const v = input.value.trim();
    if (!v || send.disabled) return;
    input.value = "";
    root.querySelector(".chips")?.remove();
    ask(v);
  };
})();
