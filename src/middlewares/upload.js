import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import mime from 'mime-types';
import { config } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

export const OUTGOING_DIR = path.join(config.uploads.dir, 'outgoing');
fs.mkdirSync(OUTGOING_DIR, { recursive: true });

// Types every Meta messaging platform accepts in some form
const ALLOWED = [
  /^image\/(jpeg|png|gif|webp)$/,
  /^video\/(mp4|3gpp|quicktime)$/,
  /^audio\/(aac|mp4|mpeg|amr|ogg|wav|x-m4a)$/,
  /^application\/(pdf|msword|vnd\.openxmlformats-officedocument\..+|vnd\.ms-excel|vnd\.ms-powerpoint|zip)$/,
  /^text\/plain$/,
];

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, OUTGOING_DIR),
  // The extension comes from the (allow-listed) MIME type, never from the client's file
  // name: "evil.html" declared as image/png must not be stored as .html and served as HTML.
  filename: (_req, file, cb) => cb(null, `${crypto.randomUUID()}.${mime.extension(file.mimetype) || 'bin'}`),
});

export const uploadAttachment = multer({
  storage,
  limits: { fileSize: config.uploads.maxBytes, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED.some((re) => re.test(file.mimetype))) return cb(null, true);
    return cb(ApiError.badRequest(`File type ${file.mimetype} is not supported`));
  },
}).single('file');
