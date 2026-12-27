import "@fontsource-variable/atkinson-hyperlegible-next";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import { isolate } from "./isolate";

void isolate().then((reloads) => {
  if (!reloads) createRoot(document.getElementById("root")!).render(<App />);
});
