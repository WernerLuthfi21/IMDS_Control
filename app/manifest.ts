import type { MetadataRoute } from "next";

// Installable on iPhone (Share → Add to Home Screen) and Android (⋮ → Install app): opens full-screen on Follow-up.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "IMDS Control Center",
    short_name: "IMDS Control",
    description: "Toyota IMDS / G-CATS follow-up, tracker and judgement workspace.",
    start_url: "/follow-up",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#ffffff",
    theme_color: "#14532d",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }
    ]
  };
}
