/* Account state comes from the server. Passwords and favorites are never stored in localStorage. */
"use strict";

window.F1Account = (() => {
  let account = { user: null, csrfToken: "", favorites: { drivers: [], teams: [] } };
  let catalog = { drivers: [], teams: [] };
  let available = false;
  let ready = false;
  let busy = false;
  let loading = false;
  let mode = "login";
  const onAccountPage = document.body.dataset.page === "account";
  const el = (id) => document.getElementById(id);
  const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);

  function status(message, error = false) {
    const node = el("account-status");
    if (node) {
      node.textContent = message;
      node.classList.toggle("is-error", error);
    }
  }

  async function api(path, method = "GET", body) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(`/api/${path}`, {
        method, credentials: "same-origin", cache: "no-store", signal: controller.signal,
        headers: {
          ...(method !== "GET" ? { "X-CSRF-Token": account.csrfToken } : {}),
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (!response.headers.get("content-type")?.includes("application/json")) {
        throw new Error("Accounts need the Python server. Run python app.py, then open http://127.0.0.1:5500.");
      }
      const data = await response.json();
      if (!response.ok) {
        const error = new Error(data.error || "The request failed. Please try again.");
        error.status = response.status;
        throw error;
      }
      return data;
    } catch (error) {
      if (error.name === "AbortError" || error instanceof TypeError) {
        throw new Error("Cannot reach the account server. Check that python app.py is running, then reload this page.");
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  function favoriteMarkup(kind, id, name) {
    return `<button type="button" class="favorite-button" data-favorite-kind="${escape(kind)}" data-favorite-id="${escape(id)}" data-favorite-name="${escape(name)}" aria-label="Favorite ${escape(name)}" aria-pressed="false" disabled><span aria-hidden="true">☆</span></button>`;
  }

  function syncButtons() {
    document.querySelectorAll("[data-favorite-id]").forEach((button) => {
      const { favoriteKind: kind, favoriteId: id, favoriteName: name } = button.dataset;
      const saved = account.favorites[kind]?.includes(id) || false;
      button.setAttribute("aria-pressed", String(saved));
      button.setAttribute("aria-label", `${saved ? "Remove" : "Favorite"} ${name}${saved ? " from favorites" : ""}`);
      button.title = !account.user ? "Sign in to save favorites" : saved ? "Remove favorite" : "Save favorite";
      button.querySelector("span").textContent = saved ? "★" : "☆";
      button.disabled = !ready || !available || busy;
    });
  }

  function itemMarkup(kind, item) {
    const portrait = `<img src="${escape(item.image)}" alt="" loading="lazy" />`;
    return `<div class="favorite-item"><div class="identity ${kind === "drivers" ? "driver-identity" : "team-identity"}">${kind === "drivers" ? `<span class="driver-portrait">${portrait}</span>` : portrait}<strong>${escape(item.name)}</strong></div>${favoriteMarkup(kind, item.id, item.name)}</div>`;
  }

  function render() {
    document.querySelectorAll("[data-account-link]").forEach((link) => {
      link.textContent = account.user ? "My Favorites" : "My Account";
    });
    if (onAccountPage) {
      el("auth-panel").hidden = !ready || Boolean(account.user);
      el("profile-panel").hidden = !account.user;
      el("auth-form").querySelectorAll("input, button").forEach((node) => {
        node.disabled = busy || !available || (node.id === "confirm-password" && mode !== "register");
      });
      document.querySelectorAll("[data-auth-mode]").forEach((node) => { node.disabled = busy; });
      el("logout-button").disabled = busy || !available;
      if (account.user) {
        el("profile-title").textContent = account.user.username;
        for (const kind of ["drivers", "teams"]) {
          const selected = catalog[kind].filter((item) => account.favorites[kind].includes(item.id));
          el(`saved-${kind}`).innerHTML = selected.length
            ? selected.map((item) => itemMarkup(kind, item)).join("")
            : `<p class="source-note">No favorite ${kind} yet. Choose some below.</p>`;
        }
        el("favorite-count").textContent = `${account.favorites.drivers.length} drivers · ${account.favorites.teams.length} teams`;
        // Keep the picker nodes stable so keyboard focus survives a save.
        if (!el("driver-picker").children.length) {
          el("driver-picker").innerHTML = catalog.drivers.map((item) => itemMarkup("drivers", item)).join("");
          el("team-picker").innerHTML = catalog.teams.map((item) => itemMarkup("teams", item)).join("");
        }
      }
    }
    syncButtons();
  }

  async function refreshSession() {
    if (loading || busy) return;
    loading = true;
    try {
      const next = await api("session");
      if (onAccountPage && !catalog.drivers.length) catalog = await api("catalog");
      account = next;
      available = true;
      status(account.user ? "Favorites saved to your account." : "Sign in to save your favorite drivers and teams.");
    } catch (error) {
      available = false;
      status(error.message, true);
    } finally {
      ready = true;
      loading = false;
      render();
    }
  }

  document.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-favorite-id]");
    if (!button || busy || !available) return;
    if (!account.user) {
      const next = `${location.pathname}${location.search}#standings`;
      location.href = `account.html?next=${encodeURIComponent(next)}`;
      return;
    }
    const { favoriteKind: kind, favoriteId: id, favoriteName: name } = button.dataset;
    const saved = account.favorites[kind].includes(id);
    const savedList = button.closest(".saved-list");
    busy = true;
    renderControls();
    status(`${saved ? "Removing" : "Saving"} ${name}…`);
    let sessionChanged = false;
    try {
      const data = await api(`favorites/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`, saved ? "DELETE" : "PUT");
      account.favorites = data.favorites;
      status(`${name} ${saved ? "removed from" : "saved to"} your favorites.`);
    } catch (error) {
      status(error.message, true);
      sessionChanged = [401, 403].includes(error.status);
    } finally {
      busy = false;
      render();
      if (savedList) {
        (savedList.querySelector("button") || document.querySelector(`#${kind === "drivers" ? "driver" : "team"}-picker [data-favorite-id="${id}"]`))?.focus();
      }
      if (sessionChanged) await refreshSession();
    }
  });

  // Disable controls without rebuilding saved lists while a request is in flight.
  function renderControls() {
    syncButtons();
    if (onAccountPage) {
      el("logout-button").disabled = busy;
      el("auth-form").querySelectorAll("input, button").forEach((node) => {
        node.disabled = busy || (node.id === "confirm-password" && mode !== "register");
      });
      document.querySelectorAll("[data-auth-mode]").forEach((node) => { node.disabled = busy; });
    }
  }

  if (onAccountPage) {
    document.querySelectorAll("[data-auth-mode]").forEach((button) => {
      button.addEventListener("click", () => {
        mode = button.dataset.authMode;
        const registering = mode === "register";
        document.querySelectorAll("[data-auth-mode]").forEach((item) => item.setAttribute("aria-pressed", String(item === button)));
        el("auth-title").textContent = registering ? "Create account" : "Sign in";
        el("auth-submit").textContent = registering ? "Create account" : "Sign in";
        el("password").autocomplete = registering ? "new-password" : "current-password";
        el("confirm-field").hidden = !registering;
        el("confirm-password").required = registering;
        el("confirm-password").disabled = !registering || !available;
        el("confirm-password").setCustomValidity("");
        if (available) status(registering ? "Choose a username and password to save your picks." : "Sign in to view your saved favorites.");
      });
    });
    for (const id of ["password", "confirm-password"]) {
      el(id).addEventListener("input", () => el("confirm-password").setCustomValidity(""));
    }
    el("auth-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      if (busy || !available) return;
      if (mode === "register" && el("password").value !== el("confirm-password").value) {
        el("confirm-password").setCustomValidity("Passwords must match.");
        el("confirm-password").reportValidity();
        return;
      }
      const credentials = { username: el("username").value.trim(), password: el("password").value };
      busy = true;
      renderControls();
      status(mode === "register" ? "Creating your account…" : "Signing in…");
      try {
        account = await api(mode, "POST", credentials);
        el("auth-form").reset();
        status(mode === "register" ? "Account created. Choose your favorites below." : "Signed in. Your favorites are ready.");
        const next = new URLSearchParams(location.search).get("next");
        if (next) {
          const destination = new URL(next, location.origin);
          if (destination.origin === location.origin && ["/", "/index.html", "/current-season.html", "/2027-season.html"].includes(destination.pathname)) {
            location.assign(destination.href);
          }
        }
      } catch (error) {
        status(error.message, true);
      } finally {
        busy = false;
        render();
        if (account.user) {
          el("profile-title").tabIndex = -1;
          el("profile-title").focus();
        }
      }
    });
    el("logout-button").addEventListener("click", async () => {
      busy = true;
      renderControls();
      try {
        account = await api("logout", "POST");
        status("Signed out. Your favorites will be here when you sign in again.");
      } catch (error) {
        status(error.message, true);
      } finally {
        busy = false;
        render();
        if (!account.user) el("username").focus();
      }
    });
    document.addEventListener("error", (event) => {
      const img = event.target;
      if (img.tagName !== "IMG" || img.dataset.fallback) return;
      img.dataset.fallback = "true";
      img.src = img.closest(".team-identity") ? "assets/team-placeholder.svg" : "assets/driver-placeholder.svg";
    }, true);
  }

  window.addEventListener("focus", refreshSession);
  refreshSession();
  return { favoriteMarkup, syncButtons };
})();
