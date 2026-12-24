import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Elimora", template: "%s · Elimora" },
  description: "Elimora turns your class notes into a tutor that cites the page, lessons on a whiteboard, flashcards, quizzes and exams.",
  icons: { icon: "/elimora-mark.svg" },
};

export const viewport: Viewport = { themeColor: "#102b2b", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full">
      <body className="min-h-full">{children}</body>
    </html>
  );
}
