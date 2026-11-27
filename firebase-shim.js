/* LEARNOVA web: stands in for claude.ai's window.claude when the site runs on GitHub Pages.
   claude.use("db") -> Firestore with the same calls the page already makes (doc, collection, onSnapshot, set, update, add).
   claude.use("user") -> the signed-in Firebase user. Anything else -> null, so the page hides that feature.
   Sign-in is email + password. Sign-up is closed: the only user is created in the Firebase console. */
(function () {
  "use strict";
  if (window.claude) return;               // inside claude.ai: leave the real one alone
  const CFG = self.LEARNOVA_FIREBASE;
  if (!CFG) return;
  const FB = "https://www.gstatic.com/firebasejs/11.0.2/";
  let boot = null, M = null;

  /* ---------- Firebase ---------- */
  function start() {
    if (boot) return boot;
    boot = (async () => {
      const [{ initializeApp }, A, F] = await Promise.all([
        import(FB + "firebase-app.js"), import(FB + "firebase-auth.js"), import(FB + "firebase-firestore.js")
      ]);
      const app = initializeApp(CFG);
      const auth = A.getAuth(app);
      const fs = F.initializeFirestore(app, {
        ignoreUndefinedProperties: true,
        localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() })
      });
      M = { app, A, F, auth, fs };
      M.user = await signedInUser();
      A.onAuthStateChanged(auth, u => { if (!u && M.user) location.reload(); });  // signed out in another tab
      return M;
    })();
    boot.catch(e => console.error("LEARNOVA: Firebase did not start", e));
    return boot;
  }

  function signedInUser() {
    return new Promise(resolve => {
      const stop = M.A.onAuthStateChanged(M.auth, u => {
        if (u) { stop(); hideLogin(); resolve(u); } else showLogin();
      });
    });
  }

  /* ---------- the db the page expects ---------- */
  const wrapDoc = s => ({ id: s.id, exists: s.exists(), data: () => s.data() });
  const wrapQuery = s => ({ docs: s.docs.map(wrapDoc), size: s.size, empty: s.empty });
  function docRef(path) {
    const ref = () => M.F.doc(M.fs, path);
    return {
      id: path.split("/").pop(), path,
      collection: name => colRef(path + "/" + name),
      onSnapshot: (cb, err) => M.F.onSnapshot(ref(), s => cb(wrapDoc(s)), err),
      get: async () => wrapDoc(await M.F.getDoc(ref())),
      set: (v, opts) => M.F.setDoc(ref(), v, opts || {}),
      update: v => M.F.updateDoc(ref(), v),
      delete: () => M.F.deleteDoc(ref())
    };
  }
  function colRef(path) {
    const ref = () => M.F.collection(M.fs, path);
    return {
      id: path.split("/").pop(), path,
      doc: id => docRef(path + "/" + id),
      onSnapshot: (cb, err) => M.F.onSnapshot(ref(), s => cb(wrapQuery(s)), err),
      get: async () => wrapQuery(await M.F.getDocs(ref())),
      add: async v => docRef(path + "/" + (await M.F.addDoc(ref(), v)).id)
    };
  }
  const db = { doc: docRef, collection: colRef };

  function userApi() {
    const u = M.user;
    const me = { id: u.uid, name: u.displayName || "", email: u.email || "", avatarUrl: u.photoURL || "", canEdit: false, isOwner: true };
    return {
      id: async () => me.id, me: async () => me,
      isOwner: async () => true, canEdit: async () => false, can: async () => null,
      profiles: async ids => Object.fromEntries((ids || []).map(id => [id, id === me.id ? me : { id, name: "" }]))
    };
  }

  window.claude = Object.freeze({
    use: async name => {
      if (name !== "db" && name !== "user") return null;
      try { await start(); } catch (_) { return null; }
      return name === "db" ? db : userApi();
    }
  });

  /* ---------- extras the page shows only on the web version ---------- */
  window.LEARNOVA_WEB = Object.freeze({
    email: () => (M && M.user && M.user.email) || "",
    signOut: async () => { await start(); await M.A.signOut(M.auth); location.reload(); },
    resetPassword: async () => { await start(); await M.A.sendPasswordResetEmail(M.auth, M.user.email); },
    push: Object.freeze({
      supported: () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && !!CFG.vapidKey,
      // iPhone shows push only for a site added to the home screen and opened from its icon
      needsInstall: () => /iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone,
      state: () => ("Notification" in window ? Notification.permission : "unsupported"),
      enable: enablePush
    })
  });

  async function enablePush() {
    await start();
    if (Notification.permission !== "granted") {
      const p = await Notification.requestPermission();
      if (p !== "granted") throw { code: "push_denied" };
    }
    const reg = await navigator.serviceWorker.register("sw.js");
    await navigator.serviceWorker.ready;
    const Msg = await import(FB + "firebase-messaging.js");
    const token = await Msg.getToken(Msg.getMessaging(M.app), { vapidKey: CFG.vapidKey, serviceWorkerRegistration: reg });
    if (!token) throw { code: "push_no_token" };
    // one doc per user (data/users/{uid}/devices), one field per device; the summary skill reads it with its service account
    const id = "d_" + token.slice(-40).replace(/[^A-Za-z0-9_]/g, "_");
    await M.F.setDoc(M.F.doc(M.fs, `data/users/${M.user.uid}/devices`),
      { [id]: { token, ua: navigator.userAgent.slice(0, 200), updatedAt: new Date().toISOString() } }, { merge: true });
    return true;
  }

  /* ---------- sign-in screen (uses the page's own styles) ---------- */
  const AUTH_ERR = {
    "auth/invalid-credential": "האימייל או הסיסמה שגויים.",
    "auth/invalid-email": "כתובת האימייל לא תקינה.",
    "auth/user-disabled": "החשבון הזה הושבת.",
    "auth/too-many-requests": "יותר מדי ניסיונות. נסה שוב בעוד כמה דקות.",
    "auth/network-request-failed": "אין חיבור לאינטרנט. בדוק את החיבור ונסה שוב.",
    "auth/missing-password": "צריך להקליד סיסמה."
  };
  let box = null;
  function showLogin() {
    if (box) return;
    box = document.createElement("div");
    box.id = "lv-login";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    box.setAttribute("aria-labelledby", "lv-login-h");
    box.style.cssText = "position:fixed;inset:0;z-index:100;display:grid;place-items:center;padding:20px;background:var(--navy,#101B35);direction:rtl;overflow:auto";
    const fld = "font:inherit;color:var(--ink);background:var(--surface);border:1px solid var(--line);border-radius:var(--r-sm,10px);padding:10px 14px;width:100%";
    box.innerHTML = `<form class="card" style="width:min(400px,100%);display:grid;gap:16px" novalidate>
      <div style="font-family:Inter,sans-serif;font-weight:800;letter-spacing:.16em;direction:ltr;text-align:right">LEARNOVA</div>
      <h1 id="lv-login-h" style="margin:0;font-size:1.4rem">כניסה לאזור האישי</h1>
      <label class="fld">אימייל<input id="lv-email" type="email" dir="ltr" autocomplete="username" required style="${fld}"></label>
      <label class="fld">סיסמה<input id="lv-pass" type="password" dir="ltr" autocomplete="current-password" required style="${fld}"></label>
      <p id="lv-err" class="small" role="alert" style="margin:0;min-height:1.4em;color:var(--ink)"></p>
      <button class="btn primary" type="submit">כניסה</button>
      <button class="btn ghost small" type="button" id="lv-reset">שכחתי סיסמה</button>
    </form>`;
    document.body.appendChild(box);
    const $ = id => box.querySelector("#" + id), err = t => { $("lv-err").textContent = t; };
    box.querySelector("form").addEventListener("submit", async e => {
      e.preventDefault();
      const email = $("lv-email").value.trim(), pass = $("lv-pass").value;
      if (!email) { err("צריך להקליד אימייל."); $("lv-email").focus(); return; }
      if (!pass) { err("צריך להקליד סיסמה."); $("lv-pass").focus(); return; }
      const b = box.querySelector("button[type=submit]");
      b.disabled = true; err("");
      try { await M.A.signInWithEmailAndPassword(M.auth, email, pass); }
      catch (x) { err(AUTH_ERR[x.code] || `הכניסה נכשלה. נסה שוב. (${x.code || "שגיאה לא ידועה"})`); b.disabled = false; }
    });
    $("lv-reset").addEventListener("click", async () => {
      const email = $("lv-email").value.trim();
      if (!email) { err("הקלד קודם את האימייל, ואז לחץ שוב."); $("lv-email").focus(); return; }
      try { await M.A.sendPasswordResetEmail(M.auth, email); err("אם הכתובת רשומה, נשלח אליה קישור לאיפוס סיסמה."); }
      catch (x) { err(AUTH_ERR[x.code] || "לא הצלחתי לשלוח קישור. נסה שוב."); }
    });
    setTimeout(() => $("lv-email").focus(), 50);
  }
  function hideLogin() { if (box) { box.remove(); box = null; } }

  start();
})();
