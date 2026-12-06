import path from 'node:path';
import express from 'express';
import { config } from '../config/env.js';

/**
 * Files under /uploads include media sent by customers (any type WhatsApp allows as a
 * "document": .html, .svg, .xml …). They are served from the API's own origin, which also
 * holds the refresh cookie, so a file that the browser renders as a page could run
 * script there and mint access tokens. Rules:
 *   - only plain raster images, audio and video are displayed inline;
 *   - everything else (PDF, Office, text, SVG, HTML, unknown) is a forced download;
 *   - every response carries a sandbox CSP and nosniff, so even a mislabelled file
 *     opened directly cannot execute script or reach the API.
 */
const INLINE_EXT = new Set([
  '.jpg', '.jpeg', '.png', '.gif', '.webp',
  '.mp4', '.m4v', '.3gp', '.3gpp', '.mov', '.qt', '.webm',
  '.mp3', '.mpga', '.m4a', '.aac', '.amr', '.ogg', '.oga', '.opus', '.wav', '.weba',
]);

const CSP = "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox";

export const serveUploads = express.static(config.uploads.dir, {
  index: false,
  dotfiles: 'deny',
  redirect: false,
  // Names are random UUIDs and never reused, so the content behind a URL never changes
  maxAge: '7d',
  immutable: true,
  setHeaders(res, filePath) {
    res.setHeader('Content-Security-Policy', CSP);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    if (!INLINE_EXT.has(path.extname(filePath).toLowerCase())) {
      res.setHeader('Content-Disposition', 'attachment');
    }
  },
});
