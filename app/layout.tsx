import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Stay With It",
  description: "A gentle focus timer for releasing side quests and returning to what matters.",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/favicon-32x32.png", sizes: "32x32", type: "image/png" },
      { url: "/favicon-192x192.png", sizes: "192x192", type: "image/png" },
      { url: "/stay-with-it-mark.svg", type: "image/svg+xml" },
    ],
    shortcut: "/favicon.ico",
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  openGraph: { title: "Stay With It", description: "A gentle focus timer for releasing side quests and returning to what matters.", type: "website", images: ["/og.png"] },
  twitter: { card: "summary_large_image", title: "Stay With It", description: "A gentle focus timer for releasing side quests and returning to what matters.", images: ["/og.png"] },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
