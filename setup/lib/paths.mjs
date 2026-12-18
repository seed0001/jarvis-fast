// Where the setup app keeps and finds things. Everything stays inside Jarvis's own folder.
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const SETUP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// JARVIS_SETUP_ROOT: a throwaway copy of Jarvis for checks (scripts/check-setup.mjs).
export const ROOT = process.env.JARVIS_SETUP_ROOT ? path.resolve(process.env.JARVIS_SETUP_ROOT) : path.resolve(SETUP, '..');
export const DATA = path.join(ROOT, 'data');
export const CONFIG = path.join(ROOT, 'config');
export const TOOLS = path.join(ROOT, 'tools');
export const MODELS = path.join(ROOT, 'models');
export const DOWNLOADS = path.join(DATA, 'setup', 'downloads');
export const STATE_FILE = path.join(DATA, 'setup', 'state.json');
export const LOG_FILE = path.join(DATA, 'setup', 'setup.log');
// uv and the Python it fetches live here, so nothing is installed outside the folder.
export const UV_DIR = path.join(TOOLS, 'uv');
mkdirSync(DOWNLOADS, { recursive: true });
