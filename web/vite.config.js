import { defineConfig } from "vite";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT = path.resolve(__dirname, ".."); // gds_3d_viewer/ (where preprocess.py lives)

// Dev-server endpoint: POST a .gds file -> runs preprocess.py -> regenerates
// public/data/*. The browser then reloads to show the new chip. Keeps the whole
// thing a single `npm run dev` with no separate backend.
function gdsUploadPlugin() {
  return {
    name: "gds-upload",
    configureServer(server) {
      server.middlewares.use("/api/upload-gds", (req, res, next) => {
        if (req.method !== "POST") return next();
        const chunks = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", () => {
          const buf = Buffer.concat(chunks);
          const safe = (req.headers["x-filename"] || "upload.gds")
            .toString().replace(/[^\w.\-]/g, "_");
          const tmp = path.join(os.tmpdir(), `gdsview_${Date.now()}_${safe}`);
          fs.writeFileSync(tmp, buf);
          console.log(`[gds-upload] ${safe} (${(buf.length / 1e6).toFixed(1)} MB) -> preprocess`);

          const py = spawn("python3", ["preprocess.py", tmp, "--force"], { cwd: PROJECT });
          let log = "";
          py.stdout.on("data", (d) => { log += d; process.stdout.write(d); });
          py.stderr.on("data", (d) => { log += d; process.stderr.write(d); });
          py.on("error", (e) => {
            res.statusCode = 500;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ ok: false, log: "spawn failed: " + e.message }));
          });
          py.on("close", (code) => {
            try { fs.unlinkSync(tmp); } catch {}
            res.setHeader("Content-Type", "application/json");
            if (code === 0) {
              res.end(JSON.stringify({ ok: true, log: log.slice(-2000) }));
            } else {
              res.statusCode = 500;
              res.end(JSON.stringify({ ok: false, log: log.slice(-4000) }));
            }
          });
        });
      });
    },
  };
}

export default defineConfig({
  plugins: [gdsUploadPlugin()],
  server: { open: true },
});
