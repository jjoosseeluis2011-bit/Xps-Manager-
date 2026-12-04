import { useEffect } from "react";

/**
 * Registra o service worker (public/sw.js) para o app poder ser instalado
 * pelo Chrome e abrir offline. Só roda em produção e no navegador.
 */
export function RegisterServiceWorker() {
  useEffect(() => {
    if (!import.meta.env.PROD) return;
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    const register = () => {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((err) => {
        console.warn("[pwa] falha ao registrar service worker:", err);
      });
    };
    if (document.readyState === "complete") register();
    else window.addEventListener("load", register, { once: true });
  }, []);
  return null;
}
