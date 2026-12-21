const configuredApi = import.meta.env.VITE_API_URL?.trim();

export const API_BASE = (
    configuredApi ||
    (import.meta.env.DEV
        ? "http://127.0.0.1:8001"
        : window.location.origin)
).replace(/\/+$/, "");

export const WS_BASE = (
    import.meta.env.VITE_WS_URL?.trim() ||
    API_BASE.replace(/^http/, "ws")
).replace(/\/+$/, "");
