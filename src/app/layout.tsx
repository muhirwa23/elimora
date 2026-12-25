import type { Metadata, Viewport } from "next";
import "./globals.css";
import { appBaseUrl } from "@/lib/base-url";

export const metadata: Metadata = {
  title: { default: "Algojua", template: "%s · Algojua" },
  description: "Algojua turns your class notes into a tutor that cites the page, lessons on a whiteboard, flashcards, quizzes and exams.",
  applicationName: "Algojua",
  metadataBase: new URL(appBaseUrl()),
  openGraph: { siteName: "Algojua", type: "website" },
};

export const viewport: Viewport = { themeColor: "#102b2b", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full">
      <body className="min-h-full">{children}</body>
    </html>
  );
}
