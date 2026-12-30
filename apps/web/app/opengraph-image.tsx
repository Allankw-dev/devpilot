import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { ImageResponse } from "next/og";

import { config } from "@/lib/config";
import { site } from "@/lib/site";

export const alt = `${config.productName}: ${site.headline}`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const font = (file: string) => readFile(join(process.cwd(), "node_modules/@fontsource", file));

/** The picture shown when someone shares the address. The ink panel of the home page (docs/DESIGN.md). */
export default async function Image() {
  const [serif, sans] = await Promise.all([
    font("instrument-serif/files/instrument-serif-latin-400-normal.woff"),
    font("ibm-plex-sans/files/ibm-plex-sans-latin-400-normal.woff"),
  ]);
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: 80,
          background: "#13171C",
          color: "#E7EBEF",
          fontFamily: "IBM Plex Sans",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 20, fontSize: 32 }}>
          <svg width="56" height="56" viewBox="0 0 32 32">
            <rect width="32" height="32" rx="8" fill="#8FA8FF" />
            <path d="M16 6.5 24.5 25 16 20.4 7.5 25Z" fill="#0D1224" />
          </svg>
          {config.productName}
        </div>
        <div style={{ display: "flex", maxWidth: 940, fontFamily: "Instrument Serif", fontSize: 112, lineHeight: 1, letterSpacing: -2 }}>
          {site.headline}
        </div>
        <div style={{ display: "flex", fontSize: 32, color: "#96A1AD" }}>Open-source AI code review for GitHub</div>
      </div>
    ),
    {
      ...size,
      fonts: [
        { name: "Instrument Serif", data: serif, weight: 400 },
        { name: "IBM Plex Sans", data: sans, weight: 400 },
      ],
    },
  );
}
