import type { Metadata, Viewport } from "next";
import "./globals.css";
import { appBaseUrl } from "@/lib/base-url";

export const metadata: Metadata = {
  title: { default: "Algojua", template: "%s · Algojua" },
  description: "Algojua is an independent mastery system for quantitative STEM and finance: SymPy-verified practice that proves you can solve unseen problems on your own.",
  applicationName: "Algojua",
  metadataBase: new URL(appBaseUrl()),
  openGraph: {
    siteName: "Algojua",
    type: "website",
    images: [
      {
        url: "/images/landing/hero-study-motion.jpg",
        width: 1280,
        height: 720,
        alt: "Algojua — independent mastery for quantitative STEM and finance",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    images: [
      {
        url: "/images/landing/hero-study-motion.jpg",
        width: 1280,
        height: 720,
        alt: "Algojua — independent mastery for quantitative STEM and finance",
      },
    ],
  },
};

export const viewport: Viewport = { themeColor: "#102b2b", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full">
      <body className="min-h-full">{children}</body>
    </html>
  );
}
