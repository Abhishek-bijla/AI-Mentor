import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { applyTheme } from "./lib/theme";
import { watchErrors } from "./lib/report";
import "@fontsource/atkinson-hyperlegible/400.css";
import "@fontsource/atkinson-hyperlegible/700.css";
import "./styles.css";
import "./workspace.css";
import "./theme.css";
import "./screens.css";

applyTheme();
watchErrors();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary whole><App /></ErrorBoundary>
  </StrictMode>,
);
