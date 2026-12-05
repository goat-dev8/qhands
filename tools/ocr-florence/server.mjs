// Self-hosted open-source reader for the photo-content check: Florence-2 base (MIT licence) OCR via transformers.js (ONNX, q4), CPU only.
// POST /read {imageB64} -> {text}. Set QHANDS_OSS_OCR_URL=https://<host>/read on the API to add it to the reader chain (after the hosted vision models, before tesseract).
// Measured on the two real task photos: reads the handwritten nonce, about 1.2 s per photo (4 s single-threaded); needs about 1 GB of memory, so it does not fit a 512 MB free instance.
import { createServer } from "node:http";
import { writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { Florence2ForConditionalGeneration, AutoProcessor, RawImage } from "@huggingface/transformers";
const ID = process.env.FLORENCE_MODEL ?? "onnx-community/Florence-2-base-ft";
const model = await Florence2ForConditionalGeneration.from_pretrained(ID, { dtype: "q4" });
const processor = await AutoProcessor.from_pretrained(ID);
let busy = Promise.resolve();
createServer((req, res) => {
  if (req.method === "GET" && req.url === "/health") { res.end('{"ok":true}'); return; }
  if (req.method !== "POST" || req.url !== "/read") { res.statusCode = 404; res.end(); return; }
  let body = ""; req.on("data", c => { body += c; if (body.length > 12e6) req.destroy(); });
  req.on("end", () => { busy = busy.then(async () => {
    try {
      const { imageB64 } = JSON.parse(body); const f = join(tmpdir(), "qh-ocr-" + randomBytes(6).toString("hex") + ".jpg"); writeFileSync(f, Buffer.from(imageB64, "base64"));
      let image; try { image = await RawImage.read(f); } finally { rmSync(f, { force: true }); }
      const inputs = await processor(image, "<OCR>"); const ids = await model.generate({ ...inputs, max_new_tokens: 60 });
      const out = processor.post_process_generation(processor.batch_decode(ids, { skip_special_tokens: false })[0], "<OCR>", image.size);
      res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ text: String(out["<OCR>"] ?? "") }));
    } catch (e) { res.statusCode = 400; res.end(JSON.stringify({ error: String(e.message).slice(0, 120) })); }
  }); });
}).listen(Number(process.env.PORT ?? 8080));
