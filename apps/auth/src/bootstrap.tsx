import { createRoot, hydrateRoot } from "react-dom/client";
import { Auth } from "./Auth";

export function bootstrap() {
  const rootEl = document.getElementById("root");
  if (rootEl) {
    if (!rootEl.innerHTML.trim()) createRoot(rootEl).render(<Auth />);
    else hydrateRoot(rootEl, <Auth />);
  }
}
