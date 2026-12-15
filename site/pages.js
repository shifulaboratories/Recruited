/* recruited.tools — behaviour for the inner pages. No dependencies.
   The enterprise form sends nothing itself: it writes an email in the visitor's
   own mail app (or copies it), so the page needs no backend and keeps no data. */
(function () {
  var TO = "william@bywilliaml.com";

  function copyText(text, btn) {
    var done = function () {
      if (!btn) return;
      var was = btn.innerHTML;
      btn.textContent = "Copied";
      setTimeout(function () { btn.innerHTML = was; }, 1600);
    };
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(done, function () { fallback(); });
    } else fallback();
    function fallback() {
      var t = document.createElement("textarea");
      t.value = text; t.setAttribute("readonly", ""); t.style.position = "fixed"; t.style.opacity = "0";
      document.body.appendChild(t); t.select();
      try { document.execCommand("copy"); done(); } catch (e) {}
      t.remove();
    }
  }
  window.rtCopy = copyText;

  var form = document.querySelector("[data-intake]");
  if (!form) return;

  function compose() {
    var f = form.elements;
    var pkgs = Array.prototype.slice.call(form.querySelectorAll('input[name="pkg"]:checked')).map(function (i) { return i.value; });
    var company = f.company.value.trim();
    var lines = [
      "Hi,",
      "",
      "We'd like to talk about Recruited for our team.",
      "",
      "Name: " + (f.name.value.trim() || "-"),
      "Company: " + (company || "-"),
      "Team size: " + (f.size.value || "-"),
      "Hires in the next year: " + (f.hires.value || "-"),
      "Interested in: " + (pkgs.join(", ") || "-"),
      "Roles: " + (f.roles.value.trim() || "-"),
    ];
    if (f.tools.value.trim()) lines.push("What we use today: " + f.tools.value.trim());
    if (f.note.value.trim()) lines.push("", f.note.value.trim());
    return {
      subject: "Recruited for " + (company || "our team"),
      body: lines.join("\n"),
    };
  }

  var note = form.querySelector("[data-intake-note]");
  function missing() {
    var bad = ["name", "company"].filter(function (n) { return !form.elements[n].value.trim(); });
    if (bad.length) {
      form.elements[bad[0]].focus();
      note.textContent = "Add your name and company first, so we know who to write back to.";
      note.classList.add("warn");
      return true;
    }
    note.classList.remove("warn");
    return false;
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (missing()) return;
    var m = compose();
    location.href = "mailto:" + TO + "?subject=" + encodeURIComponent(m.subject) + "&body=" + encodeURIComponent(m.body);
    note.textContent = "Your email app should have opened with this filled in. If it didn't, use Copy instead and send it to " + TO + ".";
  });
  form.querySelector("[data-copy-intake]").addEventListener("click", function (e) {
    if (missing()) return;
    var m = compose();
    copyText("To: " + TO + "\nSubject: " + m.subject + "\n\n" + m.body, e.currentTarget);
    note.textContent = "Copied. Paste it into any email to " + TO + ".";
  });
})();
