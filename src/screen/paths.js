// Where Jarvis's screen control keeps its parts. All of it is in this bot's own folder (carried over from
// C:\Bots\skydive-own on 2026-12-16; the big model files are hard links, so they take no second copy of disk space).
//   tools/screen/eyes-hands      the helper that sees (UI Automation, screen grabs) and works the mouse and keys
//   tools/screen/eyes-hands-src  its C# source (dotnet publish tools/screen/eyes-hands-src -c Release -o tools/screen/eyes-hands)
//   tools/screen/engine          llama.cpp that runs the two models below (CUDA build on this PC's RTX 3060 Ti, Vulkan elsewhere)
//   tools/screen/electron        Electron, only for the overlay window
//   tools/screen/overlay         the overlay (marks what the assistant is about to do; arrows in teaching mode)
//   models/screen/mage           the planner (Mage-VL-Cowork 4.7B, Q4_K_M on an 8 GB card, Q8_0 on 12 GB or more, + its vision file)
//   models/screen/qwen4          the old planner (Qwen4-35B-A3B; SCREEN_PLANNER=qwen4 puts it back)
//   models/screen/ui-tars        the vision model (UI-TARS-1.5-7B) for windows Windows can't read
//   data/screen                  logs, and workflows/ (one .json per saved workflow)
import path from 'node:path';
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const TOOLS = path.join(ROOT, 'tools', 'screen');
export const EXE = path.join(TOOLS, 'eyes-hands', 'eyes-hands.exe');
export const ENGINE = path.join(TOOLS, 'engine');
// The card llama.cpp runs on. The CUDA build (ggml-cuda.dll beside llama-server.exe) is the fast one on an NVIDIA card:
// on Ampere it reads pictures (the planner's whole input) much faster than Vulkan. Setup installs it on NVIDIA; a
// Vulkan engine already there keeps working. SCREEN_DEVICE overrides (e.g. Vulkan0, CUDA0).
export const DEVICE = process.env.SCREEN_DEVICE || (existsSync(path.join(ENGINE, 'ggml-cuda.dll')) ? 'CUDA0' : 'Vulkan0');
// Flash attention and an 8-bit KV cache: half the context memory, which is what lets the planner keep its three
// pictures of working memory inside 8 GB. Both are on for CUDA and Vulkan alike.
export const LEAN_KV = ['-fa', 'on', '-ctk', 'q8_0', '-ctv', 'q8_0'];
// The installed application is itself Electron (OpenSteward.exe in the folder, gui/desktop.js): it runs the overlay too.
const APP_EXE = path.join(ROOT, 'OpenSteward.exe');
export const ELECTRON = existsSync(APP_EXE) ? APP_EXE : path.join(TOOLS, 'electron', 'electron.exe');
export const OVERLAY_MAIN = path.join(TOOLS, 'overlay', 'main.cjs');
export const MODELS = path.join(ROOT, 'models', 'screen');
export const DATA = path.join(ROOT, 'data', 'screen');
export const LOGS = path.join(DATA, 'logs');
export const WORKFLOWS = path.join(DATA, 'workflows');
mkdirSync(LOGS, { recursive: true });
