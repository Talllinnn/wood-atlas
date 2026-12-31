import { useEffect, useState } from 'react'
import {
  CheckCircle2,
  Copy,
  Download,
  Globe,
  Loader2,
  Shield,
  Sparkles,
  X,
} from 'lucide-react'
import { useApp } from '../context/AppContext'
import {
  checkLocalPublishServer,
  downloadCatalogZip,
  publishCatalogViaLocalServer,
  type CatalogExportBundle,
} from '../lib/catalog'

interface Props {
  onClose: () => void
}

const GIT_COMMANDS = `cd C:\\Users\\tokor\\.gemini\\antigravity\\scratch\\wood-atlas
git init
git add .
git commit -m "Publish Wood Atlas catalog"
git branch -M main
# 初回のみ: GitHubで空のリポジトリ(例: wood-atlas)を作成してURLを設定
git remote add origin https://github.com/<あなたのGitHubユーザー名>/wood-atlas.git
git push -u origin main`

export function PublishModal({ onClose }: Props) {
  const { woods, toast } = useApp()
  const [stripPasswords, setStripPasswords] = useState(false)
  const [busy, setBusy] = useState(false)
  const [progressText, setProgressText] = useState('')
  const [localServerDir, setLocalServerDir] = useState<string | null>(null)
  const [result, setResult] = useState<(CatalogExportBundle & { savedDir?: string }) | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const status = await checkLocalPublishServer()
      if (!cancelled && status.available) {
        setLocalServerDir(status.targetDir ?? 'public/catalog')
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const handleAutoPublishToPublic = async () => {
    setBusy(true)
    setProgressText('データを準備中…')
    setError(null)
    try {
      const res = await publishCatalogViaLocalServer({
        stripPasswords,
        onProgress: (done, total) => setProgressText(`書き出し中… (${done} / ${total} ファイル)`),
      })
      setResult({ ...res, savedDir: res.targetDir })
      toast(
        `public/catalog へ自動保存しました（木材 ${res.woodCount} 件 / 3D ${res.modelCount} 件 / 写真 ${res.photoCount} 枚）`,
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
      setProgressText('')
    }
  }

  const handleZipDownload = async () => {
    setBusy(true)
    setError(null)
    try {
      const bundle = await downloadCatalogZip({ stripPasswords })
      setResult(bundle)
      toast(`wood-atlas-catalog.zip をダウンロードしました（${bundle.woodCount} 件）`)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const copyCommands = async () => {
    await navigator.clipboard?.writeText(GIT_COMMANDS).catch(() => undefined)
    toast('GitHub公開コマンドをコピーしました')
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-sm"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Web公開・データ共有（GitHub Pages 方式A）"
        className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-stone-200 bg-stone-900 px-5 py-4 text-stone-100">
          <div className="flex items-center gap-2.5">
            <Globe className="h-5 w-5 text-amber-400" />
            <div>
              <h2 className="text-base font-bold">
                Web公開・データ共有（方式A：GitHub Pages 完全無料公開）
              </h2>
              <p className="text-xs text-stone-400">
                現在登録されている {woods.length} 件の木材（3D・写真・属性）を公開用データとして書き出します
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="閉じる"
            className="rounded-full p-1.5 text-stone-400 hover:bg-stone-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5 text-sm text-stone-700">
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs leading-relaxed text-stone-700">
            <strong className="text-amber-900">ワンクリック自動保存に対応：</strong>
            下の<strong>「public/catalog へワンクリック自動書き出し」</strong>を押すだけで、フォルダ選択ダイアログを開かずに直接{' '}
            <code className="rounded bg-white px-1 font-mono">public/catalog/</code>{' '}
            へ全データを保存します。その後 GitHub に push すれば、<strong>追加費用0円</strong>で世界中のスマホ・別PCから同じ木材図鑑を閲覧できます。
          </div>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-stone-200 bg-stone-50 p-3 text-xs">
            <input
              type="checkbox"
              checked={stripPasswords}
              onChange={(e) => setStripPasswords(e.target.checked)}
              className="mt-0.5 rounded border-stone-300 text-amber-600 focus:ring-amber-600"
            />
            <div>
              <div className="flex items-center gap-1 font-semibold text-stone-800">
                <Shield className="h-3.5 w-3.5 text-amber-700" />
                公開データから編集用パスワードを除外する
              </div>
              <p className="mt-0.5 text-stone-500">
                オフのままでもパスワードは自動的に SHA-256 ハッシュ化（平文非公開）されます。
              </p>
            </div>
          </label>

          {/* ステップ1: 公開データの書き出し */}
          <section className="space-y-2.5">
            <h3 className="font-bold text-stone-900">
              Step 1. 公開カタログデータを書き出す
            </h3>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                disabled={busy || !localServerDir}
                onClick={() => void handleAutoPublishToPublic()}
                className="flex flex-col items-start gap-1 rounded-xl border-2 border-amber-600 bg-amber-600 p-3.5 text-left text-white shadow-sm transition hover:bg-amber-700 disabled:opacity-40"
              >
                <span className="flex items-center gap-1.5 font-bold">
                  {busy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="h-4 w-4" />
                  )}
                  {busy && progressText
                    ? progressText
                    : 'public/catalog へワンクリック自動書き出し（推奨）'}
                </span>
                <span className="text-xs text-amber-100">
                  {localServerDir
                    ? 'フォルダ選択不要！クリック1回で public/catalog/ に直接保存します'
                    : 'ローカル起動中（npm.cmd run dev）に利用できます'}
                </span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleZipDownload()}
                className="flex flex-col items-start gap-1 rounded-xl border border-stone-300 bg-white p-3.5 text-left text-stone-800 shadow-sm transition hover:bg-stone-50 disabled:opacity-40"
              >
                <span className="flex items-center gap-1.5 font-bold">
                  {busy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Download className="h-4 w-4 text-amber-700" />
                  )}
                  ZIPで一括ダウンロード
                </span>
                <span className="text-xs text-stone-500">
                  バックアップ用（ダウンロードフォルダへ保存されます）
                </span>
              </button>
            </div>

            {result && (
              <div className="space-y-1 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium text-emerald-900">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                  書き出し完了：木材 {result.woodCount} 件 ／ 3Dモデル {result.modelCount} 件 ／ 写真{' '}
                  {result.photoCount} 枚
                </div>
                {result.savedDir && (
                  <div className="pl-6 text-[11px] text-emerald-800 break-all">
                    保存先: <code className="font-mono">{result.savedDir}</code>
                  </div>
                )}
              </div>
            )}
            {error && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                {error}
              </div>
            )}
          </section>

          {/* ステップ2: GitHub Pages 無料公開手順 */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-stone-900">
                Step 2. GitHub Pages で無料公開・更新する（費用0円）
              </h3>
              <button
                type="button"
                onClick={() => void copyCommands()}
                className="inline-flex items-center gap-1 rounded border border-stone-300 px-2 py-1 text-xs text-stone-700 hover:bg-stone-100"
              >
                <Copy className="h-3.5 w-3.5" /> コマンドをコピー
              </button>
            </div>
            <ol className="list-decimal space-y-1 pl-5 text-xs text-stone-600">
              <li>
                GitHub（無料アカウント）で新規公開リポジトリ（例:{' '}
                <code className="rounded bg-stone-100 px-1">wood-atlas</code>）を作成します。
              </li>
              <li>
                リポジトリの <strong>Settings → Pages → Source</strong> を{' '}
                <strong>GitHub Actions</strong> に設定します（自動ビルド用ワークフローは同梱済みです）。
              </li>
              <li>PowerShell で以下を実行してアップロードすると、約1〜2分で公開URLが発行されます：</li>
            </ol>
            <pre className="overflow-x-auto rounded-lg bg-stone-900 p-3 text-xs leading-relaxed text-stone-100">
              <code>{GIT_COMMANDS}</code>
            </pre>
            <p className="text-xs text-stone-500">
              ※ 2回目以降の木材追加時は、Step 1のワンクリック自動書き出しを押してから{' '}
              <code className="rounded bg-stone-100 px-1">
                git add . ; git commit -m &quot;update&quot; ; git push
              </code>{' '}
              を実行するだけで公開サイトが自動更新されます。
            </p>
          </section>
        </div>
      </div>
    </div>
  )
}
