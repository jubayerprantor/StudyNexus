(function () {
  try {
    var root = document.documentElement;
    var raw = localStorage.getItem("studynexus_active_theme_payload");
    // Nothing is saved on the first launch, so follow the computer, as the app itself does.
    var saved = localStorage.getItem("studynexus_theme");
    var systemIsLight = window.matchMedia("(prefers-color-scheme: light)").matches;
    var base = saved ? (saved === "light" ? "light" : "dark") : systemIsLight ? "light" : "dark";
    var state = null;
    if (raw) {
      state = JSON.parse(raw);
      if (state && (state.base === "light" || state.base === "dark")) {
        base = state.base;
      }
    }
    root.setAttribute("data-theme", base);
    root.style.colorScheme = base;

    if (state && state.colors && typeof state.colors === "object") {
      var hexRe = /^#[0-9a-fA-F]{6}$/;
      Object.keys(state.colors).forEach(function (k) {
        var v = state.colors[k];
        if (k.indexOf("--") === 0 && typeof v === "string" && hexRe.test(v)) {
          root.style.setProperty(k, v);
        }
      });
      if (state.colors["--canvas-bg"] && hexRe.test(state.colors["--canvas-bg"])) {
        root.style.setProperty("--bg", state.colors["--canvas-bg"]);
      }
      if (state.colors["--text-primary"] && hexRe.test(state.colors["--text-primary"])) {
        root.style.setProperty("--text-main", state.colors["--text-primary"]);
        root.style.setProperty("--ink", state.colors["--text-primary"]);
      }
    }
  } catch (e) {
    // Ignore storage errors on restricted contexts.
  }
})();
