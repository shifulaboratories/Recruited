import type { MetadataRoute } from "next";

/**
 * What makes Recruited installable: from Chrome or Edge's install button, or
 * Safari's Add to Home Screen. Installed, it opens on Jobs in its own window,
 * and on an iPhone that's also what lets it receive A-tier alerts.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Recruited",
    short_name: "Recruited",
    description: "Hire from a conversation. Know who wrote the answers.",
    start_url: "/jobs",
    scope: "/",
    display: "standalone",
    background_color: "#0f1013",
    theme_color: "#0f1013",
    icons: [
      { src: "/pwa/icon/192", sizes: "192x192", type: "image/png" },
      { src: "/pwa/icon/512", sizes: "512x512", type: "image/png" },
      { src: "/pwa/icon/512?maskable=1", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
