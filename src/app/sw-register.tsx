"use client";

import { useEffect } from "react";

export function ServiceWorkerRegister() {
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      // Sin service worker la web funciona igual: un fallo al registrarlo (modo privado,
      // navegador embebido, red) no debe acabar como «Uncaught (in promise)» en consola.
      navigator.serviceWorker
        .register("/sw.js", { scope: "/", updateViaCache: "none" })
        .catch(() => {});
    }
  }, []);
  return null;
}
