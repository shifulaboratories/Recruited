/* recruited.tools free tools: the job description starter and the board
   converter. Everything runs in the visitor's browser with the app's own rules
   (recruited-lib.js, generated from src/lib); nothing typed here leaves the page. */
(function () {
  var L = window.RecruitedLib;
  if (!L) return;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
  var copy = function (t, b) { if (window.rtCopy) window.rtCopy(t, b); };

  // Boards shown in the tools, in the order small teams use them.
  var SHOW = ["onlinejobs_ph", "linkedin", "indeed", "wellfound", "upwork", "careers"];
  var boards = SHOW.map(L.boardByKey).filter(Boolean);

  /* One output pane with tabs: "Markdown" first (when asked), then a tab per
     board. Each board tab shows the text in that board's format, the
     character count against its limit, and what the board would object to. */
  function pane(root, opts) {
    var tabs = $(".out-tabs", root), body = $(".out-body", root), meta = $(".out-meta", root), cbtn = $("[data-copy]", root);
    var keys = (opts.markdown ? ["markdown"] : []).concat(boards.map(function (b) { return b.key; }));
    var current = keys[0], last = null;
    tabs.innerHTML = keys.map(function (k) {
      var name = k === "markdown" ? "Description" : L.boardByKey(k).name.replace(" Jobs", "");
      return '<button type="button" role="tab" data-k="' + k + '">' + esc(name) + "</button>";
    }).join("");
    tabs.addEventListener("click", function (e) {
      var b = e.target.closest("button[data-k]"); if (!b) return;
      current = b.dataset.k; draw();
    });
    cbtn.addEventListener("click", function () { if (last) copy(last, cbtn); });

    function draw() {
      Array.prototype.forEach.call(tabs.children, function (b) { b.setAttribute("aria-selected", b.dataset.k === current ? "true" : "false"); });
      var src = opts.read();
      if (!src.body.trim()) {
        body.innerHTML = '<p class="form-note">' + esc(opts.empty) + "</p>"; meta.innerHTML = ""; last = null; return;
      }
      if (current === "markdown") {
        last = src.body;
        body.innerHTML = '<div class="rendered">' + L.toHtml(src.body) + "</div>";
        meta.innerHTML = (src.notes || []).map(function (n) { return '<span class="warn">' + esc(n) + "</span>"; }).join("") ||
          '<span class="ok">Ready. Copy it as markdown, or pick a board for its own format.</span>';
        return;
      }
      var board = L.boardByKey(current);
      var r = L.renderListing(current, src.title || "", src.body, src.applyUrl || "");
      last = r.body;
      body.innerHTML = board.format === "html" ? '<div class="rendered">' + r.body + "</div>" : "<pre>" + esc(r.body) + "</pre>";
      var lines = [];
      lines.push("<span>" + esc(board.name) + " · " + (board.format === "html" ? "HTML, paste into the HTML view" : board.format === "rich" ? "Paste into the description box; bold and bullets carry over" : "Plain text") +
        " · " + r.body.length.toLocaleString() + " of about " + board.bodyMax.toLocaleString() + " characters</span>");
      lines.push("<span>Pay: " + esc(board.salary) + "</span>");
      (src.notes || []).concat(r.warnings).forEach(function (w) { lines.push('<span class="warn">' + esc(w) + "</span>"); });
      if (!r.warnings.length) lines.push('<span class="ok">Nothing ' + esc(board.name) + " is known to reject.</span>");
      lines.push('<span><a href="' + esc(board.postUrl) + '" rel="noopener nofollow" target="_blank">Open ' + esc(board.name) + "'s post-a-job page</a></span>");
      meta.innerHTML = lines.join("");
    }
    return draw;
  }

  /* ---- Job description starter ------------------------------------------ */
  var jd = $("[data-jd]");
  if (jd) {
    var f = jd.elements;
    f.starter.innerHTML = '<option value="">Start blank</option>' + L.STARTERS.map(function (s) {
      return '<option value="' + s.key + '">' + esc(s.name) + " — " + esc(s.blurb) + "</option>";
    }).join("");
    var EMP = { full_time: "Full time", part_time: "Part time", contract: "Contract", internship: "Internship" };

    function payLine() {
      var lo = f.payMin.value.trim(), hi = f.payMax.value.trim(), cur = f.currency.value, per = f.period.value;
      if (!lo && !hi) return "";
      var n = function (v) { return v ? Number(v.replace(/[^\d.]/g, "")).toLocaleString() : ""; };
      return cur + " " + (lo && hi ? n(lo) + " to " + n(hi) : n(lo || hi)) + " " + per;
    }

    function build() {
      var st = L.starterByKey(f.starter.value);
      var company = f.company.value.trim();
      var title = f.title.value.trim() || (st ? st.title : "");
      var out = [];
      if (f.about.value.trim() || company) {
        out.push("## About " + (company || "us"), "", f.about.value.trim() || "Two or three sentences on what " + (company || "the company") + " does and who you serve.", "");
      }
      var desc = st ? st.description : "## What you'll do\n\n- The first thing this person does every week\n- The second\n- The thing they'll own in six months\n\n## What we're looking for\n\n- What they've done before\n\n## Pay and hours\n\nTo be set.";
      var musts = f.musts.value.split("\n").map(function (s) { return s.replace(/^[-*•]\s*/, "").trim(); }).filter(Boolean);
      if (musts.length) {
        desc = desc.replace(/## What we're looking for\n\n/, "## What we're looking for\n\n" + musts.map(function (m) { return "- " + m; }).join("\n") + "\n");
      }
      var pay = payLine(), hours = f.hours.value.trim();
      var where = [EMP[f.type.value] || "", f.workplace.value === "remote" ? "remote" : f.workplace.value === "hybrid" ? "hybrid" : "on site", f.location.value.trim()].filter(Boolean).join(", ");
      var ph = ["- " + where];
      if (pay) ph.push("- Pay: " + pay);
      if (hours) ph.push("- Hours: " + hours);
      desc = desc.replace(/## Pay and hours\n\nTo be set\./, "## Pay and hours\n\n" + ph.join("\n") + (pay ? "" : "\n- Pay: to be set"));
      out.push(desc);
      var notes = [];
      if (!pay) notes.push("No pay range yet. Listings with pay get more applicants, and a growing list of places require a range in the ad (Colorado, California, New York, Washington and others in the US); the EU's Pay Transparency Directive asks employers to share starting pay before the interview.");
      if (!title) notes.push("Add a job title.");
      if (!company) notes.push("Add your company's name.");
      return { title: title, body: out.join("\n").trim() + "\n", notes: notes, applyUrl: "", starter: st };
    }

    var draw = pane($("[data-pane]"), { markdown: true, read: build, empty: "Pick a role or start blank, and the description appears here." });
    var extra = $("[data-extra]");
    function drawExtra() {
      var st = L.starterByKey(f.starter.value);
      if (!st) { extra.hidden = true; return; }
      extra.hidden = false;
      $("[data-rubric]", extra).textContent = st.rubric;
      $("[data-questions]", extra).innerHTML = st.questions.map(function (q) {
        return "<li>" + esc(q.label) + (q.required ? "" : ' <span class="opt">(optional)</span>') + "</li>";
      }).join("");
    }
    f.starter.addEventListener("change", function () {
      var st = L.starterByKey(f.starter.value);
      if (st) { f.title.value = st.title; f.type.value = st.employmentType; f.workplace.value = st.workplace; }
      drawExtra(); draw();
    });
    jd.addEventListener("input", draw);
    jd.addEventListener("submit", function (e) { e.preventDefault(); });
    f.starter.value = "ops_va"; f.starter.dispatchEvent(new Event("change"));
  }

  /* ---- Board converter --------------------------------------------------- */
  var bc = $("[data-bc]");
  if (bc) {
    var g = bc.elements;
    var drawBc = pane($("[data-pane]"), {
      markdown: false,
      read: function () {
        var notes = [];
        var u = g.apply.value.trim();
        if (u && !/^https?:\/\//.test(u)) notes.push("The apply link should start with https://.");
        return { title: g.title.value, body: g.body.value, applyUrl: u, notes: notes };
      },
      empty: "Paste a job description on the left, and each board's version appears here.",
    });
    var guide = $("[data-guide]");
    function drawGuide() {
      var k = ($(".out-tabs [aria-selected=true]") || {}).dataset;
      var b = L.boardByKey(k ? k.k : "onlinejobs_ph");
      if (!b || !guide) return;
      guide.innerHTML = "<h3>" + esc(b.name) + "</h3><p>" + esc(b.audience) + "</p>" +
        "<p class=\"lbl\">What gets a listing rejected or buried</p><ul>" + b.rules.map(function (r) { return "<li>" + esc(r) + "</li>"; }).join("") + "</ul>" +
        "<p class=\"lbl\">What does better</p><ul>" + b.craft.map(function (r) { return "<li>" + esc(r) + "</li>"; }).join("") + "</ul>";
    }
    bc.addEventListener("input", drawBc);
    bc.addEventListener("submit", function (e) { e.preventDefault(); });
    $(".out-tabs").addEventListener("click", function () { setTimeout(drawGuide, 0); });
    drawBc(); drawGuide();
  }
})();
