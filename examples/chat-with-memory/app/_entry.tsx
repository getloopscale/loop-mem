import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { LoopZeroUIProvider, Toaster } from "loopzero-ui";
import HomePage from "./page";
import "./globals.css";

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Root element #root not found in index.html");
}

createRoot(rootElement).render(
  <StrictMode>
    <LoopZeroUIProvider>
      <Toaster>
        <HomePage />
      </Toaster>
    </LoopZeroUIProvider>
  </StrictMode>,
);
