import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Algojua",
    short_name: "Algojua",
    description: "Your class notes, turned into a tutor that teaches back.",
    start_url: "/app",
    display: "standalone",
    background_color: "#fffefa",
    theme_color: "#102b2b",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
