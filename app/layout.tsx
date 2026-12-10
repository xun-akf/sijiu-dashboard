import type { Metadata } from "next";
import "./globals.css";
import "./support-overrides.css";

export const metadata: Metadata = {
  title: "四九充电·周度经营看板",
  description: "查看2026年1月至今的充电站经营数据、利润、尖峰平谷与单站明细。",
  icons: {
    icon: "/favicon.svg?v=green-bolt-20261210",
    shortcut: "/favicon.svg?v=green-bolt-20261210",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className="antialiased">{children}</body>
    </html>
  );
}
