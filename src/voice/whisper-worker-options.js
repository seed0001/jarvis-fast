import fs from 'node:fs';
import path from 'node:path';

// Which weight files a local Whisper loads, by what's in its folder under ./models (2026-12-16).
// large-v3-turbo is kept as fp16 for the graphics card (DirectML) and q4 for the CPU, the only builds downloaded;
// older models (whisper-base.en) have plain weights and need nothing set.
export function modelOptions(model, device, cacheDir) {
  const dir = path.join(cacheDir, model, 'onnx');
  const has = (f) => fs.existsSync(path.join(dir, f));
  const pick = device === 'cpu' ? ['q4', 'fp16'] : ['fp16', 'q4'];
  for (const d of pick) {
    if (has(`encoder_model_${d}.onnx`) && has(`decoder_model_merged_${d}.onnx`)) return { dtype: { encoder_model: d, decoder_model_merged: d } };
  }
  return {};
}
