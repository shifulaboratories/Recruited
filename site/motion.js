/* recruited.tools — the page's motion. No dependencies.
   Everything here is an enhancement: without it the page is finished and
   readable, and with reduced motion asked for, every piece shows its end state. */
(function () {
  "use strict";
  var doc = document.documentElement;
  var calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  /* ---- Theme ------------------------------------------------------------ */
  function applyShots() {
    var light = doc.getAttribute("data-theme") === "light";
    $$("img[data-dark]").forEach(function (img) { img.src = light ? img.dataset.light : img.dataset.dark; });
  }
  var tbtn = $("[data-theme-toggle]");
  if (tbtn) {
    tbtn.addEventListener("click", function () {
      var light = doc.getAttribute("data-theme") === "light";
      doc.setAttribute("data-theme", light ? "dark" : "light");
      try { localStorage.setItem("rt-theme", light ? "dark" : "light"); } catch (e) {}
      tbtn.setAttribute("aria-label", light ? "Switch to light mode" : "Switch to dark mode");
      applyShots();
      if (window.__sankey) window.__sankey();
    });
  }
  applyShots();

  /* ---- Words: split headings so each word rises on its own --------------- */
  $$("[data-words]").forEach(function (el) {
    var base = +(el.dataset.delay || 0);
    var words = el.textContent.trim().split(/\s+/);
    el.textContent = "";
    words.forEach(function (w, i) {
      var o = document.createElement("span"); o.className = "w";
      var n = document.createElement("span"); n.textContent = w; n.style.setProperty("--d", base + i);
      o.appendChild(n); el.appendChild(o);
      if (i < words.length - 1) el.appendChild(document.createTextNode(" "));
    });
  });

  /* ---- Reveal on scroll ------------------------------------------------- */
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (!e.isIntersecting) return;
      e.target.classList.add("in");
      io.unobserve(e.target);
      e.target.dispatchEvent(new CustomEvent("revealed"));
    });
  }, { rootMargin: "0px 0px -12% 0px", threshold: 0.08 });
  $$("[data-reveal], [data-words], .cell").forEach(function (el) {
    /* The hero is on screen at load: it plays straight away, staggered by --i. */
    if (calm || el.closest(".hero")) { requestAnimationFrame(function () { el.classList.add("in"); }); return; }
    io.observe(el);
  });

  /* ---- Nav and scroll progress ------------------------------------------ */
  var nav = $("[data-nav]"), bar = $(".progress"), ticking = false;
  function onScroll() {
    ticking = false;
    var y = window.scrollY, h = document.body.scrollHeight - innerHeight;
    nav.classList.toggle("scrolled", y > 12);
    bar.style.setProperty("--p", h > 0 ? (y / h).toFixed(4) : 0);
    tilt();
  }
  addEventListener("scroll", function () { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
  $$(".nav-sheet a").forEach(function (a) { a.addEventListener("click", function () { $(".nav-menu").removeAttribute("open"); }); });

  /* ---- Product frame: flattens as it scrolls into view ------------------ */
  var stage = $("[data-tilt]");
  function tilt() {
    if (!stage || calm) return;
    var r = stage.getBoundingClientRect();
    var t = Math.min(1, Math.max(0, (innerHeight - r.top) / (innerHeight * 0.75)));
    var f = stage.querySelector(".shot-frame");
    f.style.setProperty("--tilt", (14 * (1 - t)).toFixed(2) + "deg");
    f.style.setProperty("--sc", (0.94 + 0.06 * t).toFixed(3));
  }
  onScroll();

  /* ---- Spotlight cards and magnetic buttons ----------------------------- */
  $$("[data-spot]").forEach(function (c) {
    c.addEventListener("pointermove", function (e) {
      var r = c.getBoundingClientRect();
      c.style.setProperty("--mx", (e.clientX - r.left) + "px");
      c.style.setProperty("--my", (e.clientY - r.top) + "px");
    });
  });
  if (!calm && matchMedia("(hover: hover)").matches) {
    $$("[data-magnet]").forEach(function (b) {
      b.addEventListener("pointermove", function (e) {
        var r = b.getBoundingClientRect();
        b.style.setProperty("--mx", ((e.clientX - r.left - r.width / 2) * 0.18).toFixed(1) + "px");
        b.style.setProperty("--my", ((e.clientY - r.top - r.height / 2) * 0.3).toFixed(1) + "px");
      });
      b.addEventListener("pointerleave", function () { b.style.setProperty("--mx", "0px"); b.style.setProperty("--my", "0px"); });
    });
  }

  /* ---- Counters ---------------------------------------------------------- */
  $$("[data-count]").forEach(function (el) {
    var to = +el.dataset.count;
    function run() {
      if (calm) { el.textContent = to; return; }
      var t0 = performance.now(), d = 1600;
      (function f(t) {
        var k = Math.min(1, (t - t0) / d); k = 1 - Math.pow(1 - k, 4);
        el.textContent = Math.round(to * k);
        if (k < 1) requestAnimationFrame(f);
      })(t0);
    }
    var o = new IntersectionObserver(function (es) { if (es[0].isIntersecting) { o.disconnect(); run(); } }, { threshold: 0.6 });
    o.observe(el);
  });

  /* ---- Typing helper ----------------------------------------------------- */
  function typeInto(el, text, speed, token) {
    el.textContent = ""; el.classList.add("typing");
    return new Promise(function (resolve) {
      var i = 0;
      (function step() {
        if (token.dead) return resolve();
        i += 1 + (Math.random() < 0.3 ? 1 : 0);
        el.textContent = text.slice(0, i);
        if (i >= text.length) { el.classList.remove("typing"); return resolve(); }
        setTimeout(step, speed + Math.random() * speed);
      })();
    });
  }

  /* ---- Hero flow --------------------------------------------------------- */
  var flow = $("[data-flow]");
  if (flow) {
    var svg = $(".wires", flow), says = $$("[data-say]", flow), boards = $$("[data-board]", flow), apps = $$("[data-app]", flow);
    var NS = "http://www.w3.org/2000/svg", texts = says.map(function (s) { return s.textContent; });
    var chat = $(".chat", flow), appsBox = $(".apps", flow);
    var wiresA = [], wiresB = [];

    function rel(el) {
      var f = flow.getBoundingClientRect(), r = el.getBoundingClientRect();
      return { l: r.left - f.left, r: r.right - f.left, t: r.top - f.top, b: r.bottom - f.top, cy: (r.top + r.bottom) / 2 - f.top };
    }
    function curve(x1, y1, x2, y2) { var m = (x1 + x2) / 2; return "M" + x1 + " " + y1 + " C" + m + " " + y1 + " " + m + " " + y2 + " " + x2 + " " + y2; }
    function layout() {
      if (getComputedStyle(svg).display === "none") return;
      while (svg.firstChild) svg.removeChild(svg.firstChild);
      wiresA = []; wiresB = [];
      var c = rel(chat), ab = rel(appsBox);
      boards.forEach(function (b, i) {
        var r = rel(b);
        var pa = document.createElementNS(NS, "path"); pa.setAttribute("d", curve(c.r, c.cy, r.l, r.cy)); svg.appendChild(pa); wiresA.push(pa);
        var pb = document.createElementNS(NS, "path"); pb.setAttribute("d", curve(r.r, r.cy, ab.l, ab.t + 25 + i * 58)); svg.appendChild(pb); wiresB.push(pb);
        [pa, pb].forEach(function (p) { p.style.setProperty("--len", Math.ceil(p.getTotalLength())); });
      });
    }
    function light(path) {
      if (!path) return;
      path.classList.remove("lit"); void path.getBBox(); path.classList.add("lit");
    }
    function pulse(path, dur) {
      if (!path || calm) return;
      var c = document.createElementNS(NS, "circle"); c.setAttribute("r", "3");
      var len = path.getTotalLength(), t0 = performance.now();
      svg.appendChild(c);
      (function f(t) {
        var k = Math.min(1, (t - t0) / dur), e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
        var p = path.getPointAtLength(len * e); c.setAttribute("cx", p.x); c.setAttribute("cy", p.y);
        c.style.opacity = k > .9 ? (1 - k) * 10 : 1;
        if (k < 1) requestAnimationFrame(f); else c.remove();
      })(t0);
    }
    function place(order) { order.forEach(function (a, i) { a.style.setProperty("--y", i); }); }
    function reset() {
      flow.classList.remove("p-reply", "p-calls", "sorted");
      says.forEach(function (s) { s.textContent = ""; });
      boards.forEach(function (b) { b.classList.remove("writing", "ready"); });
      apps.forEach(function (a) { a.classList.remove("in"); });
      place(apps);
      $$("path", svg).forEach(function (p) { p.classList.remove("lit"); });
    }
    function finished() {
      says.forEach(function (s, i) { s.textContent = texts[i]; });
      flow.classList.add("p-reply", "p-calls", "sorted");
      boards.forEach(function (b) { b.classList.add("ready"); });
      apps.forEach(function (a) { a.classList.add("in"); });
      place(apps.slice().sort(function (x, y) { return x.dataset.tier - y.dataset.tier; }));
    }

    var token = { dead: false }, visible = false, running = false;
    async function play() {
      if (running) return; running = true;
      var tk = token;
      while (visible && !tk.dead) {
        reset(); layout();
        await wait(500);
        await typeInto(says[0], texts[0], 26, tk); if (tk.dead) break;
        await wait(450); flow.classList.add("p-reply");
        await typeInto(says[1], texts[1], 16, tk); if (tk.dead) break;
        flow.classList.add("p-calls");
        await wait(500);
        for (var i = 0; i < boards.length; i++) {
          if (tk.dead) break;
          boards[i].classList.add("writing"); light(wiresA[i]); pulse(wiresA[i], 700);
          await wait(260);
        }
        await wait(500);
        for (var j = 0; j < boards.length; j++) { boards[j].classList.remove("writing"); boards[j].classList.add("ready"); await wait(120); }
        await wait(300);
        for (var k = 0; k < apps.length; k++) {
          if (tk.dead) break;
          var src = [3, 0, 1, 4, 1][k];
          light(wiresB[k]); pulse(wiresB[src], 650);
          await wait(320); apps[k].classList.add("in");
          await wait(260);
        }
        await wait(900);
        flow.classList.add("sorted");
        place(apps.slice().sort(function (x, y) { return x.dataset.tier - y.dataset.tier; }));
        await wait(5200);
      }
      running = false;
    }
    if (calm) { finished(); }
    else {
      new IntersectionObserver(function (es) {
        visible = es[0].isIntersecting;
        if (visible) { token = { dead: false }; play(); }
        else { token.dead = true; }
      }, { threshold: 0.25 }).observe(flow);
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(layout);
      var rz; addEventListener("resize", function () { clearTimeout(rz); rz = setTimeout(layout, 150); });
    }
  }

  /* ---- Provenance demo --------------------------------------------------- */
  var pv = $("[data-pv]");
  if (pv) {
    var SAMPLES = [
      {
        q: "Tell us about a process you set up that someone else still uses.",
        ev: [["t", "I set up the refund queue for a 12-person support team: one shared inbox, three labels, and a rule that nothing waits more "], ["b", 5], ["t", "longer than a day. Two years on, they "], ["b", 5], ["t", "the team still runs it the same way."]],
        verdict: '<span class="tag" style="color:var(--typed);background:var(--line)">Typed</span><br>Typed at a steady pace, with corrections.'
      },
      {
        q: "A customer writes in angry that their order is late for the third time. What do you write back?",
        ev: [["t", "I would "], ["b", 8], ["away", 52], ["p", "In today's fast-paced world, customer satisfaction is paramount. I would begin by acknowledging the customer's frustration, empathizing with their experience, and assuring them that their concerns are valued."]],
        verdict: '<span class="tag" style="color:var(--pasted);background:oklch(from var(--pasted) l c h / .14)">Pasted</span><br>Pasted in one go after 52 seconds away from the page. Worth asking for a real example on the call.'
      },
      {
        q: "Why this role?",
        ev: [["t", "I am passionate about leveraging my skills to drive operational excellence and deliver seamless experiences for every customer."]],
        ai: true,
        verdict: '<span class="tag" style="color:var(--ai);background:oklch(from var(--ai) l c h / .14)">Typed · likely AI</span><br>Stock phrasing, one sentence, no specifics. A hint, not a finding.'
      }
    ];
    var tabs = $$("[data-pv-tab]", pv), ink = $(".pv-tabs-ink", pv);
    var qEl = $("[data-pv-q]", pv), aEl = $("[data-pv-a]", pv), track = $("[data-pv-track]", pv), head = $("[data-pv-head]", pv);
    var sT = $("[data-pv-typed]", pv), sP = $("[data-pv-pasted]", pv), sF = $("[data-pv-fix]", pv), sA = $("[data-pv-away]", pv), clock = $("[data-pv-clock]", pv);
    var mT = $("[data-pv-mix-t]", pv), mP = $("[data-pv-mix-p]", pv), verdict = $("[data-pv-verdict]", pv);
    var cur = 0, pvTok = { dead: true }, auto = true, pvVisible = false;

    function moveInk(i) {
      var b = tabs[i], r = b.getBoundingClientRect(), p = b.parentNode.getBoundingClientRect();
      ink.style.width = r.width + "px"; ink.style.transform = "translateX(" + (r.left - p.left) + "px)";
    }
    function select(i) {
      cur = i;
      tabs.forEach(function (t, j) { t.setAttribute("aria-selected", j === i ? "true" : "false"); });
      moveInk(i);
    }
    /* Simulated seconds for the timeline: a keystroke is ~0.22s, a correction
       ~0.4s, time away is what it says. Playback is much faster than that. */
    function plan(s) {
      var t = 0, items = [];
      s.ev.forEach(function (e) {
        if (e[0] === "t") { for (var i = 0; i < e[1].length; i++) { items.push({ k: "t", ch: e[1][i], at: t }); t += 0.22; } }
        else if (e[0] === "b") { for (var j = 0; j < e[1]; j++) { items.push({ k: "b", at: t }); t += 0.15; } t += 0.6; }
        else if (e[0] === "away") { items.push({ k: "away", s: e[1], at: t }); t += e[1]; }
        else if (e[0] === "p") { items.push({ k: "p", text: e[1], at: t }); t += 0.3; }
      });
      return { items: items, total: t + 1 };
    }
    function fmt(s) { s = Math.round(s); return Math.floor(s / 60) + ":" + ("0" + (s % 60)).slice(-2); }
    function mark(cls, x, w, h) {
      var d = document.createElement("span"); d.className = cls; d.style.left = x + "%";
      if (w != null) d.style.width = w + "%";
      if (h != null) d.style.height = h + "px";
      track.appendChild(d);
    }
    async function run(i, tk) {
      var s = SAMPLES[i], P = plan(s);
      qEl.textContent = s.q; aEl.innerHTML = ""; aEl.classList.remove("ai-flag");
      $$(".k,.p,.aw,.bk", track).forEach(function (n) { n.remove(); });
      verdict.innerHTML = "&nbsp;"; head.style.left = "0%";
      var typed = 0, pasted = 0, fixes = 0, away = 0;
      var seg = null, caret = document.createElement("span"); caret.className = "caret"; aEl.appendChild(caret);
      function upd(t) {
        sT.textContent = typed; sP.textContent = pasted; sF.textContent = fixes; sA.textContent = away + "s";
        var tot = typed + pasted || 1;
        mT.style.width = (typed / tot * 100) + "%"; mP.style.width = (pasted / tot * 100) + "%";
        clock.textContent = fmt(t); head.style.left = (t / P.total * 100) + "%";
      }
      upd(0);
      for (var n = 0; n < P.items.length; n++) {
        if (tk.dead) return;
        var it = P.items[n], x = it.at / P.total * 100;
        if (it.k === "t") {
          if (!seg || seg.className !== "seg-t") { seg = document.createElement("span"); seg.className = "seg-t"; aEl.insertBefore(seg, caret); }
          seg.textContent += it.ch; typed++;
          mark("k", x, null, 6 + Math.random() * 22);
          upd(it.at); await wait(calm ? 0 : 22);
        } else if (it.k === "b") {
          if (seg && seg.textContent.length) { seg.textContent = seg.textContent.slice(0, -1); typed--; }
          fixes++; mark("bk", x); upd(it.at); await wait(calm ? 0 : 55);
        } else if (it.k === "away") {
          mark("aw", x, it.s / P.total * 100);
          for (var a = 1; a <= it.s; a += 4) { if (tk.dead) return; away = Math.min(a, it.s); upd(it.at + away); await wait(calm ? 0 : 30); }
          away = it.s; upd(it.at + it.s); await wait(calm ? 0 : 250);
        } else if (it.k === "p") {
          seg = document.createElement("span"); seg.className = "seg-p"; seg.textContent = it.text; aEl.insertBefore(seg, caret);
          pasted += it.text.length; mark("p", x, 1.6); upd(it.at);
          await wait(calm ? 0 : 400);
        }
      }
      upd(P.total);
      caret.remove();
      if (s.ai) { await wait(calm ? 0 : 300); aEl.classList.add("ai-flag"); }
      verdict.innerHTML = s.verdict;
    }
    async function loop() {
      var tk = pvTok;
      while (!tk.dead) {
        await run(cur, tk);
        if (tk.dead || !auto) return;
        await wait(3800);
        if (tk.dead || !auto) return;
        select((cur + 1) % SAMPLES.length);
      }
    }
    function start() { pvTok.dead = true; pvTok = { dead: false }; loop(); }
    tabs.forEach(function (t, i) {
      t.addEventListener("click", function () { auto = false; select(i); start(); });
    });
    select(0);
    addEventListener("resize", function () { moveInk(cur); });
    new IntersectionObserver(function (es) {
      var v = es[0].isIntersecting;
      if (v && !pvVisible) { pvVisible = true; start(); }
      else if (!v && pvVisible) { pvVisible = false; pvTok.dead = true; }
    }, { threshold: 0.3 }).observe(pv);
  }

  /* ---- Sankey: an illustrative role, laid out from data ------------------ */
  var sk = $("[data-sankey]");
  if (sk) {
    var css = function (v) { return getComputedStyle(doc).getPropertyValue(v).trim(); };
    var N = [
      { id: "li", n: "LinkedIn", v: 92, c: 0 }, { id: "oj", n: "OnlineJobs.ph", v: 71, c: 0 }, { id: "in", n: "Indeed", v: 38, c: 0 }, { id: "cp", n: "Careers page", v: 13, c: 0 },
      { id: "met", n: "Met must-haves", v: 61, c: 1, col: "--primary" }, { id: "miss", n: "Missed one", v: 153, c: 1, col: "--tier-c" },
      { id: "a", n: "A tier", v: 9, c: 2, col: "--tier-a" }, { id: "b", n: "B tier", v: 22, c: 2, col: "--tier-b" }, { id: "cc", n: "C tier", v: 30, c: 2, col: "--tier-c" },
      { id: "iv", n: "Interviewed", v: 6, c: 3, col: "--ai" },
      { id: "h", n: "Hired", v: 1, c: 4, col: "--success" }
    ];
    var L = [
      ["li", "met", 24], ["li", "miss", 68], ["oj", "met", 27], ["oj", "miss", 44], ["in", "met", 6], ["in", "miss", 32], ["cp", "met", 4], ["cp", "miss", 9],
      ["met", "a", 9], ["met", "b", 22], ["met", "cc", 30],
      ["a", "iv", 5], ["b", "iv", 1], ["iv", "h", 1]
    ];
    function draw() {
      var NS = "http://www.w3.org/2000/svg", W = 1000, H = 400, nw = 10, k = 300 / 214;
      var xs = [0, 270, 520, 740, 900];
      var by = {}; N.forEach(function (n) { by[n.id] = n; n.out = 0; n.inn = 0; n.h = Math.max(3, n.v * k); n.x = xs[n.c]; });
      function stack(ids, y, g) { ids.forEach(function (id) { by[id].y = y; y += by[id].h + g; }); }
      stack(["li", "oj", "in", "cp"], 29, 14);
      by.met.y = 60; by.miss.y = H - by.miss.h;
      var mc = by.met.y + by.met.h / 2, g2 = by.a.h + by.b.h + by.cc.h + 20;
      stack(["a", "b", "cc"], mc - g2 / 2, 10);
      by.iv.y = by.a.y + by.a.h / 2 + 6; by.h.y = by.iv.y + by.iv.h / 2 - 1.5;
      while (sk.firstChild) sk.removeChild(sk.firstChild);
      var defs = document.createElementNS(NS, "defs"), clip = document.createElementNS(NS, "clipPath"); clip.id = "sk-clip";
      var cr = document.createElementNS(NS, "rect"); cr.setAttribute("x", -20); cr.setAttribute("y", -20); cr.setAttribute("height", H + 40);
      cr.setAttribute("width", sk.classList.contains("in") || calm ? W + 200 : 0); cr.setAttribute("class", "reveal-clip");
      clip.appendChild(cr); defs.appendChild(clip); sk.appendChild(defs);
      var g = document.createElementNS(NS, "g"); g.setAttribute("clip-path", "url(#sk-clip)"); sk.appendChild(g);
      var boardCol = css("--primary");
      L.forEach(function (l) {
        var s = by[l[0]], t = by[l[1]], w = Math.max(1.5, l[2] * k);
        var y0 = s.y + s.out, y1 = t.y + t.inn; s.out += w; t.inn += w;
        var x0 = s.x + nw, x1 = t.x, m = (x0 + x1) / 2;
        var p = document.createElementNS(NS, "path");
        p.setAttribute("d", "M" + x0 + " " + y0 + " C" + m + " " + y0 + " " + m + " " + y1 + " " + x1 + " " + y1 + " L" + x1 + " " + (y1 + w) + " C" + m + " " + (y1 + w) + " " + m + " " + (y0 + w) + " " + x0 + " " + (y0 + w) + "Z");
        p.setAttribute("class", "ln"); p.setAttribute("fill", css(t.col || "--primary") || boardCol);
        var ti = document.createElementNS(NS, "title"); ti.textContent = s.n + " → " + t.n + ": " + l[2]; p.appendChild(ti);
        g.appendChild(p);
      });
      N.forEach(function (n) {
        var r = document.createElementNS(NS, "rect");
        r.setAttribute("x", n.x); r.setAttribute("y", n.y); r.setAttribute("width", nw); r.setAttribute("height", n.h); r.setAttribute("rx", 3);
        r.setAttribute("fill", css(n.col || "--muted")); r.setAttribute("class", "nd"); g.appendChild(r);
        var tx = document.createElementNS(NS, "text");
        tx.setAttribute("x", n.x + nw + 8); tx.setAttribute("y", n.y + n.h / 2 + 4);
        tx.textContent = n.n + " ";
        var v = document.createElementNS(NS, "tspan"); v.setAttribute("class", "v"); v.textContent = n.v; tx.appendChild(v);
        g.appendChild(tx);
      });
    }
    window.__sankey = draw;
    draw();
    var so = new IntersectionObserver(function (es) {
      if (!es[0].isIntersecting) return; so.disconnect(); sk.classList.add("in");
      var r = sk.querySelector(".reveal-clip"); if (r) requestAnimationFrame(function () { r.setAttribute("width", 1200); });
    }, { threshold: 0.3 });
    so.observe(sk);
  }

  /* ---- Product shots: tabs that advance on their own until touched ------ */
  var shots = $("[data-shots]");
  if (shots) {
    var stabs = $$("[data-shot-tab]", shots), pics = $$("[data-shot]", shots), si = 0, timer = null, DUR = 6000;
    shots.style.setProperty("--dur", DUR + "ms");
    function show(i) {
      si = i;
      stabs.forEach(function (t, j) { t.setAttribute("aria-selected", j === i ? "true" : "false"); });
      pics.forEach(function (p, j) { p.classList.toggle("on", j === i); });
    }
    function tick() { clearTimeout(timer); timer = setTimeout(function () { show((si + 1) % pics.length); tick(); }, DUR); }
    stabs.forEach(function (t, i) { t.addEventListener("click", function () { clearTimeout(timer); shots.classList.add("paused"); show(i); }); });
    if (calm) shots.classList.add("paused");
    else new IntersectionObserver(function (es) {
      if (shots.classList.contains("paused")) return;
      if (es[0].isIntersecting) { show(si); tick(); } else clearTimeout(timer);
    }, { threshold: 0.3 }).observe(shots);
  }
})();
