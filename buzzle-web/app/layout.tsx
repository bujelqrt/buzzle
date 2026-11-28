import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Caveat, Plus_Jakarta_Sans } from "next/font/google";
import IntroLoader from "../components/IntroLoader";
import RouteCurtain from "../components/RouteCurtain";
import siteUrl from "../lib/site";
import "./globals.css";

const caveat = Caveat({
  subsets: ["latin"],
  weight: ["400", "700"],
  display: "swap",
  variable: "--font-caveat",
});

const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
  variable: "--font-jakarta",
});

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: "Buzzle - Downloader Media",
  description:
    "Periksa link dan unduh video, audio, gambar, atau file dari TikTok, Instagram, Threads, X, Facebook, YouTube, SoundCloud, MediaFire, Bilibili, Douyin, RedNote, dan SnackVideo.",
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title: "Buzzle - Downloader Media",
    description:
      "Periksa link dan unduh video, audio, gambar, atau file dari TikTok, Instagram, Threads, X, Facebook, YouTube, SoundCloud, MediaFire, Bilibili, Douyin, dan RedNote.",
    url: "/",
    siteName: "Buzzle",
    locale: "id_ID",
    type: "website",
    images: [
      {
        url: "/og-buzzle.jpg",
        secureUrl: `${siteUrl}/og-buzzle.jpg`,
        width: 1200,
        height: 630,
        alt: "Buzzle - Downloader Media untuk TikTok, Instagram, Threads, X, Facebook, YouTube, SoundCloud, MediaFire, Bilibili, Douyin, dan RedNote",
        type: "image/jpeg",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Buzzle - Downloader Media",
    description:
      "Periksa link dan unduh video, audio, gambar, atau file dari TikTok, Instagram, Threads, X, Facebook, YouTube, SoundCloud, MediaFire, Bilibili, Douyin, dan RedNote.",
    images: ["/og-buzzle.jpg"],
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="id" className={`${caveat.variable} ${jakarta.variable}`}>
      <body>
        <IntroLoader />
        <RouteCurtain />
        {children}
      </body>
    </html>
  );
}
