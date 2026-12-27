(function () {
  const root = document.documentElement;
  const themeColor = document.querySelector('meta[name="theme-color"]');
  let savedTheme;

  try {
    savedTheme = localStorage.getItem("theme");
  } catch (error) {
    savedTheme = null;
  }

  let theme = savedTheme === "dark" || savedTheme === "light"
    ? savedTheme
    : root.dataset.theme === "dark" || root.dataset.theme === "light"
      ? root.dataset.theme
      : "dark";
  const toggle = document.querySelector("[data-theme-toggle]");

  function applyTheme(nextTheme) {
    theme = nextTheme;
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
    if (toggle) {
      toggle.setAttribute("aria-pressed", String(theme === "dark"));
      toggle.setAttribute("aria-label", `Switch to ${theme === "dark" ? "light" : "dark"} mode`);
      toggle.textContent = theme === "dark" ? "Light" : "Dark";
    }

    if (themeColor) {
      themeColor.content = theme === "dark" ? "#071322" : "#f1f6f8";
    }
  }

  applyTheme(theme);

  if (toggle) {
    toggle.hidden = false;
    toggle.addEventListener("click", () => {
      applyTheme(theme === "dark" ? "light" : "dark");

      try {
        localStorage.setItem("theme", theme);
        savedTheme = theme;
      } catch (error) {
        // The selected theme still applies when storage is unavailable.
      }
    });
  }

  const header = document.querySelector('.site-header');
  const shadeHeader = () => header.classList.toggle('scrolled', scrollY > 8);
  shadeHeader();
  window.addEventListener('scroll', shadeHeader, { passive: true });

  const menuButton = document.querySelector(".nav-menu-toggle");
  if (menuButton) {
    const nav = menuButton.closest(".nav");
    const links = document.getElementById(menuButton.getAttribute("aria-controls"));
    const compact = window.matchMedia("(max-width: 850px)");

    function setMenu(open) {
      menuButton.setAttribute("aria-expanded", String(open));
      menuButton.setAttribute("aria-label", open ? "Close navigation" : "Open navigation");
      menuButton.querySelector("path").setAttribute("d", open ? "M6 6l12 12M18 6 6 18" : "M4 7h16M4 12h16M4 17h16");
    }

    menuButton.hidden = false;
    menuButton.addEventListener("click", () => setMenu(menuButton.getAttribute("aria-expanded") !== "true"));
    links.addEventListener("click", () => setMenu(false));
    nav.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && menuButton.getAttribute("aria-expanded") === "true") {
        setMenu(false);
        menuButton.focus();
      }
    });
    nav.addEventListener("focusout", (event) => {
      if (event.relatedTarget && !nav.contains(event.relatedTarget)) setMenu(false);
    });
    document.addEventListener("click", (event) => {
      if (!nav.contains(event.target) && menuButton.getAttribute("aria-expanded") === "true") setMenu(false);
    });
    compact.addEventListener("change", () => setMenu(false));
  }

  const buttons = document.querySelectorAll("[data-copy]");
  const status = document.querySelector("[data-copy-status]");
  let request = 0, resetTimer;
  function clearFeedback() {
    for (const button of buttons) {
      button.removeAttribute("data-state");
      button.textContent = "Copy";
    }
    status.textContent = "";
  }
  for (const button of buttons) {
    button.hidden = false;
    button.addEventListener("click", async () => {
      const current = ++request;
      clearTimeout(resetTimer);
      clearFeedback();
      try {
        await navigator.clipboard.writeText(button.dataset.copy);
        if (current !== request) return;
        button.dataset.state = "success";
        button.textContent = "Copied";
        status.textContent = "Email address copied.";
        resetTimer = setTimeout(clearFeedback, 2500);
      } catch {
        if (current !== request) return;
        const range = document.createRange();
        range.selectNodeContents(button.previousElementSibling);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        status.textContent = "Address selected. Choose Copy in your device’s menu.";
      }
    });
  }
}());
