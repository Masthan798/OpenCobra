/* OpenCobra minimal dashboard: health check, session list, live event stream. */
(function () {
  "use strict";

  var API = window.location.origin;

  fetch(API + "/health")
    .then(function (r) { return r.json(); })
    .then(function (body) {
      var el = document.getElementById("health");
      el.textContent = "Server: " + (body.status === "ok" ? "healthy" : JSON.stringify(body));
      el.classList.add("ok");
    })
    .catch(function (err) {
      document.getElementById("health").textContent = "Server unreachable: " + err;
    });

  fetch(API + "/sessions")
    .then(function (r) { return r.json(); })
    .then(function (body) {
      var ul = document.getElementById("sessions");
      ul.innerHTML = "";
      (body.sessions || []).forEach(function (s) {
        var li = document.createElement("li");
        li.textContent = s.id + " — " + s.provider + "/" + s.model + " (" + s.messageCount + " messages)";
        ul.appendChild(li);
      });
      if (!ul.children.length) {
        var li = document.createElement("li");
        li.textContent = "No sessions yet.";
        ul.appendChild(li);
      }
    })
    .catch(function () { /* listed on next refresh */ });

  var eventsEl = document.getElementById("events");
  eventsEl.textContent = "";
  var ws = new WebSocket(wsUrl());
  ws.onmessage = function (msg) {
    eventsEl.textContent += msg.data + "\n";
    eventsEl.scrollTop = eventsEl.scrollHeight;
  };
  ws.onerror = function () {
    eventsEl.textContent += "websocket error\n";
  };

  function wsUrl() {
    var proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    return proto + "//" + window.location.host + "/ws";
  }
})();
