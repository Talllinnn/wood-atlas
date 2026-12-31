import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { IncomingMessage, ServerResponse } from 'node:http'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, type Plugin } from 'vite'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

/**
 * ローカル開発サーバー (`npm.cmd run dev`) 実行時のみ有効になる公開カタログ自動書き出しAPI。
 * Chrome/Edge の showDirectoryPicker が `.gemini` 等のドット付きフォルダを「システムファイル」として
 * 拒否する制限を回避し、フォルダ選択ダイアログ無しでワンクリックで `public/catalog/` に直接保存する。
 */
function localCatalogPublishPlugin(): Plugin {
  const publicRoot = path.resolve(__dirname, 'public')
  const catalogRoot = path.resolve(publicRoot, 'catalog')

  const sendJson = (res: ServerResponse, status: number, body: unknown) => {
    res.statusCode = status
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify(body))
  }

  const readBody = (req: IncomingMessage): Promise<Buffer> =>
    new Promise((resolve, reject) => {
      const chunks: Buffer[] = []
      req.on('data', (chunk: Buffer | Uint8Array) => chunks.push(Buffer.from(chunk)))
      req.on('end', () => resolve(Buffer.concat(chunks)))
      req.on('error', reject)
    })

  return {
    name: 'wood-atlas-local-catalog-publish',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/__api/publish-catalog')) {
          next()
          return
        }

        try {
          const parsed = new URL(req.url, 'http://localhost')

          if (req.method === 'GET' && parsed.pathname === '/__api/publish-catalog/status') {
            sendJson(res, 200, { available: true, targetDir: catalogRoot })
            return
          }

          if (req.method === 'POST' && parsed.pathname === '/__api/publish-catalog/begin') {
            fs.mkdirSync(catalogRoot, { recursive: true })
            fs.rmSync(path.join(catalogRoot, 'models'), { recursive: true, force: true })
            fs.rmSync(path.join(catalogRoot, 'photos'), { recursive: true, force: true })
            sendJson(res, 200, { ok: true, targetDir: catalogRoot })
            return
          }

          if (req.method === 'POST' && parsed.pathname === '/__api/publish-catalog/file') {
            const relPath = (parsed.searchParams.get('path') ?? '').replace(/\\/g, '/')
            if (!relPath.startsWith('catalog/') || relPath.includes('..')) {
              sendJson(res, 400, { ok: false, error: '不正な出力先パスです' })
              return
            }
            const dest = path.resolve(publicRoot, relPath)
            if (!dest.startsWith(catalogRoot + path.sep)) {
              sendJson(res, 400, { ok: false, error: '出力先が catalog フォルダ外です' })
              return
            }
            const buf = await readBody(req)
            fs.mkdirSync(path.dirname(dest), { recursive: true })
            fs.writeFileSync(dest, buf)
            sendJson(res, 200, { ok: true, bytes: buf.length })
            return
          }

          sendJson(res, 404, { ok: false, error: 'Not found' })
        } catch (e) {
          sendJson(res, 500, {
            ok: false,
            error: e instanceof Error ? e.message : String(e),
          })
        }
      })
    },
  }
}

// https://vite.dev/config/
// base: './' により GitHub Pages (https://<user>.github.io/<repo>/) でもルート配信でもそのまま動作
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), localCatalogPublishPlugin()],
  server: {
    watch: {
      ignored: ['**/public/catalog/**'],
    },
  },
  build: { chunkSizeWarningLimit: 2000 },
})
