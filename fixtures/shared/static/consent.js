/* Aviso de cookies FICTICIO para pruebas. Configurable con data-layout y data-analytics. */
(function () {
  var s = document.currentScript;
  var layout = s.getAttribute("data-layout") || "primera"; // primera | segunda
  var analytics = s.getAttribute("data-analytics") || "consentimiento"; // consentimiento | antes | tras-rechazo
  function getC(n) {
    var m = document.cookie.split("; ").filter(function (c) { return c.indexOf(n + "=") === 0; })[0];
    return m ? m.split("=")[1] : null;
  }
  function loadGA() {
    var sc = document.createElement("script");
    sc.src = "http://analytics.radar.test/ga.js";
    document.head.appendChild(sc);
  }
  var banner = null;
  function set(v) {
    document.cookie = "consentimiento_cookies=" + v + "; path=/; max-age=31536000";
    if (banner) { banner.remove(); banner = null; }
    if (v === "aceptadas") loadGA();
    if (v === "rechazadas" && analytics === "tras-rechazo") loadGA();
  }
  function btn(text, fn) {
    var b = document.createElement("button");
    b.type = "button"; b.textContent = text; b.onclick = fn;
    b.style.cssText = "margin:4px;padding:8px 14px";
    return b;
  }
  function show() {
    if (banner) banner.remove();
    banner = document.createElement("div");
    banner.id = "aviso-cookies";
    banner.setAttribute("role", "dialog");
    banner.style.cssText = "position:fixed;left:0;right:0;bottom:0;background:#fff;border-top:2px solid #333;padding:16px;z-index:9999;font-family:sans-serif";
    var p = document.createElement("p");
    p.textContent = "Usamos cookies propias y de terceros para analizar el uso de la web. Puedes aceptarlas, rechazarlas o configurarlas.";
    banner.appendChild(p);
    banner.appendChild(btn("Aceptar", function () { set("aceptadas"); }));
    if (layout === "primera") banner.appendChild(btn("Rechazar", function () { set("rechazadas"); }));
    banner.appendChild(btn("Configurar", function () {
      banner.innerHTML = "";
      var t = document.createElement("p");
      t.textContent = "Configuración de cookies: técnicas (siempre activas) y de analítica.";
      banner.appendChild(t);
      banner.appendChild(btn("Rechazar todas", function () { set("rechazadas"); }));
      banner.appendChild(btn("Aceptar todas", function () { set("aceptadas"); }));
    }));
    document.body.appendChild(banner);
  }
  var choice = getC("consentimiento_cookies");
  if (analytics === "antes" && !choice) loadGA();
  if (choice === "aceptadas") loadGA();
  if (choice === "rechazadas" && analytics === "tras-rechazo") loadGA();
  document.addEventListener("DOMContentLoaded", function () {
    if (!choice) show();
    var r = document.getElementById("reabrir-cookies");
    if (r) r.addEventListener("click", function (e) { e.preventDefault(); show(); });
  });
})();
