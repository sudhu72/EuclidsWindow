import React from "react";
import { createRoot } from "react-dom/client";
import "katex/dist/katex.min.css";
import "./styles.css";
import App from "./App";
import { AuthProvider, installAuthFetch } from "./auth";
import { installDwell } from "./dwell";
import { installScan } from "./scan";

installAuthFetch();
installDwell(); // dwell to click, if this browser has it switched on
installScan(); // switch scanning over the whole app, if the access profile asks for it

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AuthProvider>
      <App />
    </AuthProvider>
  </React.StrictMode>
);
