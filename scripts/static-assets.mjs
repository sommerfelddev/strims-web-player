import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import QRCode from "qrcode";
import branding from "../src/branding.json" with { type: "json" };

const output = process.argv[2];
const manifest = {
  name: branding.name,
  short_name: branding.shortName,
  start_url: "./",
  scope: "./",
  display: "standalone",
  theme_color: "#101113",
  background_color: "#101113",
  icons: [
    { src: "./icon-192.png", sizes: "192x192", type: "image/png" },
    { src: "./icon-512.png", sizes: "512x512", type: "image/png" },
    {
      src: "./icon-512.png",
      sizes: "512x512",
      type: "image/png",
      purpose: "maskable",
    },
  ],
};

await writeFile(
  join(output, "manifest.webmanifest"),
  JSON.stringify(manifest, null, 2) + "\n",
);

if (branding.moneroAddress) {
  await QRCode.toFile(
    join(output, "donation.png"),
    `monero:${branding.moneroAddress}`,
    {
      margin: 4,
      scale: 8,
    },
  );
}
