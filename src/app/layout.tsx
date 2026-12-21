import type { Metadata } from "next";
import "./spine.css";
import "./globals.css";
import { Providers } from "./providers";
import { Header } from "@/components/spine/Header";
import { ErrorReporter } from "@/components/spine/ErrorReporter";

export const metadata: Metadata = {
  title: "Spine · Lend and borrow on RISE",
  description: "Curated Morpho vaults and borrow markets on RISE, plus the curator console.",
  icons: {
    icon: "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 26 26"><rect x="2" y="2" width="22" height="22" rx="7" fill="#6e56cf"/><path d="M8 17V9l5 5 5-5v8" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'),
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" style={{ colorScheme: "light" }} suppressHydrationWarning>
      <head>
        {/* apply the saved theme before first paint (light unless the visitor picked dark) */}
        <script dangerouslySetInnerHTML={{ __html: `try{var t=localStorage.getItem("spine-theme");document.documentElement.style.colorScheme=t==="dark"?"dark":"light"}catch(e){}` }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link href="https://fonts.googleapis.com/css2?family=Hanken+Grotesk:wght@400;500;600;700&family=Space+Grotesk:wght@600;700&display=swap" rel="stylesheet" />
      </head>
      <body>
        <Providers>
          <ErrorReporter />
          <Header />
          <main style={{ paddingBottom: 48 }}>{children}</main>
        </Providers>
      </body>
    </html>
  );
}
