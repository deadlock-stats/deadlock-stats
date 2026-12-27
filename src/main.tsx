import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { retryNow } from "./lib/retry";
import { installTooltips } from "./lib/tooltip";
import "./styles.css";

// Only the page's visibility counts by default. On a second screen the window stays visible while the
// player is in the game, so coming back to it has to count as well.
focusManager.setEventListener((onFocus) => {
  const changed = () => onFocus();
  window.addEventListener("focus", changed);
  document.addEventListener("visibilitychange", changed);
  return () => {
    window.removeEventListener("focus", changed);
    document.removeEventListener("visibilitychange", changed);
  };
});

const queryClient = new QueryClient({
  defaultOptions: {
    // Everything goes through the Rust side, and much of it is on this PC. Without this, no request
    // starts while Windows reports no network, and a page loads forever instead of saying so.
    mutations: { networkMode: "always" },
    queries: {
      networkMode: "always",
      refetchOnReconnect: true,
      refetchOnWindowFocus: false,
      // The Rust side caches every API answer for 5 minutes or longer (api.rs `ttl_for`), so a page
      // switch within that time reuses the parsed data instead of another IPC round trip and zod pass.
      staleTime: 5 * 60 * 1000,
      retry: retryNow,
    },
  },
});

const root = document.getElementById("root");
if (!root) throw new Error("#root missing");

installTooltips();

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
