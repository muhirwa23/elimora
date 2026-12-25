import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Algojua", template: "%s · Algojua" },
  description: "Algojua turns your class notes into a tutor that cites the page, lessons on a whiteboard, flashcards, quizzes and exams.",
  applicationName: "Algojua",
  metadataBase: new URL(process.env.BETTER_AUTH_URL || process.env.APP_URL || "http://localhost:3000"),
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
