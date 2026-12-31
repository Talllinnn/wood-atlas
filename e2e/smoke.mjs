// 簡易E2Eスモークテスト: `npm run dev` を起動した状態で `node e2e/smoke.mjs`
// システムの Chrome を使用 (playwright-core / ブラウザDL不要)
import { chromium } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'
import { createServer } from 'vite'

const OUT = process.env.SHOT_DIR ?? 'e2e/shots'
fs.mkdirSync(OUT, { recursive: true })

const viteServer = await createServer({
  server: { port: 5188, host: '127.0.0.1' },
})
await viteServer.listen()
const resolvedPort = viteServer.httpServer?.address()?.port ?? 5188
const BASE = `http://127.0.0.1:${resolvedPort}/`

const browser = await chromium.launch({
  channel: 'chrome',
  args: [
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--allow-insecure-localhost',
  ],
})
const page = await browser.newPage({ viewport: { width: 1500, height: 950 } })
const logs = []
page.on('console', (m) => ['error', 'warning'].includes(m.type()) && logs.push(`[${m.type()}] ${m.text()}`))
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`))

const results = []
const check = (name, ok, extra = '') => {
  results.push(ok)
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`)
}
const shot = (n) => page.screenshot({ path: path.join(OUT, n + '.png') })

await page.goto(BASE)
await page.waitForSelector('img[alt^="木材"]', { timeout: 60000 })
let n = await page.locator('img[alt^="木材"]').count()
check('初期ダミー木材が7〜10件表示される', n >= 7 && n <= 10, `${n}件`)
check('A1,A2,A3,A5,A8,C1,C2 が存在', (await Promise.all(['A1','A2','A3','A5','A8','C1','C2'].map((id) => page.locator(`img[alt="木材 ${id}"]`).count()))).every((c) => c === 1))
await shot('01-library')

// 検索
await page.fill('input[type="search"]', 'ケヤキ')
n = await page.locator('img[alt^="木材"]').count()
check('キーワード検索(樹種)で絞り込み', n === 2, `${n}件`)
await page.fill('input[type="search"]', 'c')
n = await page.locator('img[alt^="木材"]').count()
check('キーワード検索(ID/保管場所) "c"', n >= 2, `${n}件`)
await page.fill('input[type="search"]', '')

// 色系統
await page.locator('aside').getByRole('button', { name: '淡黄色' }).click()
n = await page.locator('img[alt^="木材"]').count()
check('色系統フィルタ(淡黄色)', n >= 1 && n < 9, `${n}件`)
await page.locator('aside').getByRole('button', { name: /クリア/ }).click()

// 重さ/E
const nums = page.locator('aside input[type="number"]')
await nums.nth(0).fill('10') // 重さ min
n = await page.locator('img[alt^="木材"]').count()
check('重さ>=10kg フィルタ', n === 2, `${n}件 (A2 11.8, D1 14.4)`)
await page.locator('aside').getByRole('button', { name: /クリア/ }).click()
await nums.nth(2).fill('10') // E min
n = await page.locator('img[alt^="木材"]').count()
check('ヤング係数>=10GPa フィルタ', n === 3, `${n}件 (A5, A8, D1)`)
await page.locator('aside').getByRole('button', { name: /クリア/ }).click()

// スライダー
const lenMin = page.getByLabel('長さ L 下限')
await lenMin.evaluate((el) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '2000')
  el.dispatchEvent(new Event('input', { bubbles: true }))
})
n = await page.locator('img[alt^="木材"]').count()
check('長さスライダー(>=2000mm)', n === 3, `${n}件 (A2 2000, C1 3000, C2 2400)`)
await shot('02-filtered')
await page.locator('aside').getByRole('button', { name: /クリア/ }).click()

// モーダル
await page.locator('img[alt="木材 A5"]').click()
await page.waitForSelector('[role="dialog"] canvas', { timeout: 30000 })
await page.waitForTimeout(2500)
check('モーダルで3Dキャンバス表示', await page.locator('[role="dialog"] canvas').count() === 1)
check('ダウンロードボタンが存在する', await page.getByRole('button', { name: /3Dファイルをダウンロード/ }).first().isVisible())
check('情報を編集ボタンが存在する', await page.getByRole('button', { name: /情報を編集/ }).isVisible())

// 3Dモデルダウンロードの動作確認
const [download] = await Promise.all([
  page.waitForEvent('download'),
  page.getByRole('button', { name: /3Dファイルをダウンロード/ }).first().click(),
])
check('3Dファイルダウンロード完了', (await download.suggestedFilename()).includes('A5'))

// 情報再編集のテスト（パスワード未設定木材 -> パスワード設定 -> 次回ロック照合）
await page.getByRole('button', { name: /情報を編集/ }).click()
await page.waitForSelector('text=部材情報の再編集')
// パスワードを 'secret123' に設定し、保管場所を更新
await page.locator('[role="dialog"] input[type="password"]').fill('secret123')
await page.locator('[role="dialog"] input[value="第1倉庫 B棚"]').fill('第1倉庫 B-99棚')
await page.getByRole('button', { name: '変更を保存' }).click()
await page.waitForSelector('text=第1倉庫 B-99棚', { timeout: 10000 })
check('編集内容が反映された', (await page.locator('[role="dialog"]').innerText()).includes('B-99'))

// もう一度「情報を編集」をクリック -> 今度はパスワード照合ダイアログが出るはず
await page.getByRole('button', { name: /情報を編集/ }).click()
await page.waitForSelector('text=編集用パスワードを入力')
// 間違ったパスワード
await page.locator('input[placeholder="パスワードを入力"]').fill('wrongpass')
await page.getByRole('button', { name: /ロック解除して編集/ }).click()
check('パスワード誤りでエラー表示', (await page.locator('text=パスワードが一致しません').count()) > 0)
// 正しいパスワード
await page.locator('input[placeholder="パスワードを入力"]').fill('secret123')
await page.getByRole('button', { name: /ロック解除して編集/ }).click()
await page.waitForSelector('text=部材情報の再編集')
check('正しいパスワードでロック解除成功', await page.getByRole('button', { name: '変更を保存' }).isVisible())
await page.locator('[role="dialog"]').getByRole('button', { name: 'キャンセル' }).first().click()

await shot('03-viewer-dims-on')
await page.getByRole('button', { name: /寸法線/ }).click()
await page.waitForTimeout(500)
await shot('04-viewer-dims-off')
// OrbitControls ドラッグ
const cv = page.locator('[role="dialog"] canvas')
const box = await cv.boundingBox()
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 + 160, box.y + box.height / 2 + 40, { steps: 8 }); await page.mouse.up()
await page.mouse.wheel(0, -300)
await page.waitForTimeout(700)
await shot('05-viewer-rotated')
await page.getByRole('button', { name: '寸法線 OFF' }).click()
await page.getByRole('button', { name: /設計リストに追加する/ }).click()
await page.waitForTimeout(300)
check('設計リスト追加でバッジ=1', (await page.locator('header button:has-text("設計リスト")').innerText()).includes('1'))
check('問い合わせボタン表示', await page.getByRole('button', { name: /問い合わせ先へ連絡する/ }).isEnabled())
await page.keyboard.press('Escape')

// アップロード
await page.getByRole('tab', { name: /木材アップロード/ }).click()
await page.setInputFiles('[data-testid="model-input"]', [
  'public/samples/E1.obj',
  'public/samples/T1.obj',
  'public/samples/P2_tilted.obj',
])
await page.waitForFunction(() => document.querySelectorAll('main .rounded-xl.border.bg-white').length === 3, null, { timeout: 30000 })
await page.waitForTimeout(1000)

const fE1 = page.locator('main .rounded-xl.border.bg-white').nth(0)
const idVal = await fE1.locator('input:not([type])').first().inputValue().catch(() => '')
const e1Dims = await fE1.locator('input[type="number"]').evaluateAll((els) => els.slice(1, 4).map((e) => e.value))
check('OBJ: 部材名自動入力', idVal === 'E1', idVal)
check('OBJ: 寸法自動算出 1500×100×60', e1Dims.join(',') === '1500,100,60', e1Dims.join(','))
check('OBJ: 最適概形「直方体」自動判定', (await fE1.innerText()).includes('直方体'))
check('OBJ: 色はデフォルト木目色', (await fE1.locator('input[type="color"]').inputValue()).toLowerCase() === '#b88a5a')

// 三角板 (T1.obj: 厚さ56mm, 直角辺261x175mm)
const fT1Card = page.locator('main .rounded-xl.border.bg-white').nth(1)
const mainTextT1 = await fT1Card.innerText()
check('三角板(T1): 最適概形「三角柱」自動判定（円錐・円柱ではない）', mainTextT1.includes('三角柱') && !mainTextT1.includes('円錐') && !mainTextT1.includes('φ375'))
check('三角板(T1): 3辺寸法と厚さが概形寸法に反映', mainTextT1.includes('56') && (mainTextT1.includes('261') || mainTextT1.includes('175')))

// 傾いた平行四辺形板材 (P2_tilted.obj: 3D任意回転, 厚さ56mm)
const fP2Card = page.locator('main .rounded-xl.border.bg-white').nth(2)
const mainTextP2 = await fP2Card.innerText()
check('傾いた平行四辺形(P2): 最適概形「直方体」自動判定（三角柱への誤判定なし）', mainTextP2.includes('直方体') && !mainTextP2.includes('三角柱'))
check('傾いた平行四辺形(P2): 3D傾きから厚み56mmと辺寸法を正確に抽出', mainTextP2.includes('56') && (mainTextP2.includes('260') || mainTextP2.includes('261') || mainTextP2.includes('178') || mainTextP2.includes('179')))

// GLB (DBのA2を再アップロード)
const glb = await page.evaluate(async () => {
  const db = await new Promise((res) => { const r = indexedDB.open('wood-atlas'); r.onsuccess = () => res(r.result) })
  const entry = await new Promise((res) => { const r = db.transaction('models').objectStore('models').get('A2'); r.onsuccess = () => res(r.result) })
  return Array.from(new Uint8Array(await entry.blob.arrayBuffer()))
})
await page.setInputFiles('[data-testid="model-input"]', [{ name: 'Z7.glb', mimeType: 'model/gltf-binary', buffer: Buffer.from(glb) }])
await page.waitForFunction(() => document.querySelectorAll('main .rounded-xl.border.bg-white').length === 4, null, { timeout: 30000 })
await page.waitForTimeout(1000)

const fZ7 = page.locator('main .rounded-xl.border.bg-white').nth(3)
const z7Dims = await fZ7.locator('input[type="number"]').evaluateAll((els) => els.slice(1, 4).map((e) => e.value))
check('GLB: 寸法自動算出 2000×120×120', z7Dims.join(',') === '2000,120,120', z7Dims.join(','))
const col2 = await fZ7.locator('input[type="color"]').inputValue()
check('GLB: テクスチャから色抽出(デフォルト色以外)', col2.toLowerCase() !== '#b88a5a', col2)
await shot('06-upload-drafts')

// 樹種連動 + 重さ推計 (E1: ナラ 670kg/m³, 実体積 0.009m³ => 6.0kg)
const f1 = page.locator('main .rounded-xl.border.bg-white').nth(0)
await f1.locator('select').first().selectOption('ナラ')
const densityE1 = await f1.locator('input[type="number"]').nth(0).inputValue()
check('ナラ選択で密度 670 kg/m³ が自動入力', densityE1 === '670', densityE1)
await f1.getByRole('button', { name: /推計/ }).click()
const w = await f1.locator('input[type="number"]').nth(4).inputValue()
check('実体積×密度による重さ推計 (0.009m³ × 670 = 6.0kg)', Number(w) === 6, w)
await f1.getByRole('button', { name: '保存' }).click()
await page.waitForTimeout(400)

// T1 保存 (スギ)
const fT1 = page.locator('main .rounded-xl.border.bg-white').nth(1)
await fT1.locator('select').first().selectOption('スギ')
await fT1.getByRole('button', { name: '保存' }).click()
await page.waitForTimeout(400)

// P2 保存 (ケヤキ)
const fP2 = page.locator('main .rounded-xl.border.bg-white').nth(2)
await fP2.locator('select').first().selectOption('ケヤキ')
await fP2.getByRole('button', { name: '保存' }).click()
await page.waitForTimeout(400)

// Z7 保存 (ヒノキ)
const f2 = page.locator('main .rounded-xl.border.bg-white').nth(3)
await f2.locator('select').first().selectOption('ヒノキ')
await f2.getByRole('button', { name: '保存' }).click()
await page.waitForTimeout(500)

// CSV
await page.setInputFiles('[data-testid="csv-input"]', ['public/samples/import_sample.csv'])
await page.waitForSelector('text=件を更新しました')
const rep = await page.locator('text=件を更新しました').first().innerText()
check('CSVインポート: 2件更新', rep.startsWith('2'), rep)
check('CSV: 未登録部材名(ZZ9)を報告', (await page.locator('main').innerText()).includes('ZZ9'))

// リロード後も残る
await page.reload()
await page.waitForSelector('img[alt^="木材"]', { timeout: 60000 })
n = await page.locator('img[alt^="木材"]').count()
check('リロード後も保持(9+4=13件)', n === 13, `${n}件`)

// E1 の確認
await page.fill('input[type="search"]', 'E1')
await page.locator('img[alt="木材 E1"]').click()
await page.waitForSelector('[role="dialog"] canvas', { timeout: 30000 })
await page.waitForTimeout(1500)
const dlgE1 = await page.locator('[role="dialog"]').innerText()
check('CSVの属性がE1に反映(ナラ/1.2kg/11.5GPa/森の木材店)', dlgE1.includes('ナラ') && dlgE1.includes('1.2 kg') && dlgE1.includes('11.5 GPa') && dlgE1.includes('03-1234-5678'))
check('E1詳細モーダルに最適概形「直方体」が表示される', dlgE1.includes('直方体'))
await page.keyboard.press('Escape')

// 傾いた平行四辺形 P2 の詳細確認
await page.fill('input[type="search"]', 'P2')
await page.locator('img[alt^="木材 P2"]').click()
await page.waitForSelector('[role="dialog"] canvas', { timeout: 30000 })
await page.waitForTimeout(1500)
const dlgP2 = await page.locator('[role="dialog"]').innerText()
check('P2詳細モーダル: 最適概形「直方体」が表示される（三角柱ではない）', dlgP2.includes('直方体') && !dlgP2.includes('三角柱'))
check('P2詳細モーダル: 厚さ56mmが概形寸法に正しく反映されている', dlgP2.includes('56'))
await page.keyboard.press('Escape')

// 三角板 T1 の確認（円錐やφ375ではなく「三角柱」として描画・表示されること）
await page.fill('input[type="search"]', 'T1')
await page.locator('img[alt="木材 T1"]').click()
await page.waitForSelector('[role="dialog"] canvas', { timeout: 30000 })
await page.waitForTimeout(2000)
const dlgT1 = await page.locator('[role="dialog"]').innerText()
check('T1詳細モーダル: 最適概形「三角柱」が表示される', dlgT1.includes('三角柱'))
check('T1詳細モーダル: 円錐・円柱・φ375の誤判定が完全に解消されている', !dlgT1.includes('円錐') && !dlgT1.includes('φ375'))
await shot('07-viewer-triangle-prism')
await page.keyboard.press('Escape')

await page.getByRole('tab', { name: /簡易設計/ }).click()
await shot('08-simulator')
check('設計リストがリロード後も保持(A5)', (await page.locator('main').innerText()).includes('A5'))

// --- 新機能テスト: 項目別ソート・新規属性フィルタ・写真のみ登録・公開ZIP書き出し ---
await page.getByRole('tab', { name: /木材図鑑/ }).click()
await page.fill('input[type="search"]', '')

// 1. 構造健全率ソート（降順: A2=96% が先頭付近に来ること）と昇順切替
await page.selectOption('[data-testid="sort-select"]', 'soundness')
const firstSoundDesc = await page.locator('section .grid > div').first().innerText()
check('構造健全率ソート(降順: 96%が先頭)', firstSoundDesc.includes('A2') && firstSoundDesc.includes('96%'), firstSoundDesc.split('\n')[0])
await page.click('[data-testid="sort-dir-button"]')
const firstSoundAsc = await page.locator('section .grid > div').first().innerText()
check('構造健全率ソート(昇順切替: 74%のB2が先頭、未設定は末尾)', firstSoundAsc.includes('B2') && firstSoundAsc.includes('74%'), firstSoundAsc.split('\n')[0])

// 2. 短手断面積(太さ W×H)ソート & 入手年ソート & 産地ソート
await page.selectOption('[data-testid="sort-select"]', 'crossSection')
const firstArea = await page.locator('section .grid > div').first().innerText()
check('短手断面積ソート(D1: 300×50=150cm²が最大)', firstArea.includes('D1'), firstArea.split('\n')[0])

await page.selectOption('[data-testid="sort-select"]', 'acquiredYear')
const firstYear = await page.locator('section .grid > div').first().innerText()
check('入手年ソート(2026年が先頭)', firstYear.includes('2026年'))

await page.selectOption('[data-testid="sort-select"]', 'id')

// 3. 産地フィルタ
await page.locator('aside select').selectOption('奈良県吉野')
n = await page.locator('img[alt^="木材"]').count()
check('産地フィルタ(奈良県吉野)', n === 1, `${n}件`)
await page.locator('aside').getByRole('button', { name: /クリア/ }).click()

// 4. 写真のみ（3Dモデルなし）での新規木材登録 + 産地・入手年・構造健全率入力
await page.getByRole('tab', { name: /木材アップロード/ }).click()
// 1x1 JPEG テスト用バッファをページ内Canvasで生成
const sampleJpg = await page.evaluate(async () => {
  const c = document.createElement('canvas')
  c.width = 120
  c.height = 90
  const ctx = c.getContext('2d')
  ctx.fillStyle = '#B98452'
  ctx.fillRect(0, 0, 120, 90)
  const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.9))
  return Array.from(new Uint8Array(await blob.arrayBuffer()))
})
await page.setInputFiles('[data-testid="photo-only-input"]', [
  { name: 'PH1_1.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(sampleJpg) },
  { name: 'PH1_2.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(sampleJpg) },
])
await page.waitForSelector('text=写真のみ登録', { timeout: 15000 })
const fPh = page.locator('main .rounded-xl.border.bg-white').last()
await fPh.locator('select').first().selectOption('ヒノキ')
await fPh.locator('input[placeholder*="奈良県吉野"]').fill('高知県魚梁瀬')
await fPh.locator('input[placeholder*="2025"]').fill('2023')
await fPh.locator('input[placeholder*="0〜100"]').fill('91')
await fPh.getByRole('button', { name: '保存' }).click()
await page.waitForTimeout(500)

// 図鑑に戻り PH1 が写真2枚・健全率91%・高知県魚梁瀬として表示され、写真ギャラリーが開くことを確認
await page.getByRole('tab', { name: /木材図鑑/ }).click()
await page.fill('input[type="search"]', 'PH1')
n = await page.locator('img[alt="木材 PH1"]').count()
check('写真のみ登録木材(PH1)が図鑑に表示される', n === 1)
const phCardText = await page.locator('section .grid > div').first().innerText()
check('カードに健全率91%・産地・入手年が表示される', phCardText.includes('91%') && phCardText.includes('高知県魚梁瀬') && phCardText.includes('2023年'))
await page.locator('img[alt="木材 PH1"]').click()
await page.waitForSelector('[role="dialog"]', { timeout: 10000 })
await page.waitForTimeout(400)
const phDlgText = await page.locator('[role="dialog"]').innerText()
check('PH1詳細モーダルに産地・入手年・構造健全率・写真枚数が表示される', phDlgText.includes('高知県魚梁瀬') && phDlgText.includes('2023 年') && phDlgText.includes('91%') && phDlgText.includes('2 枚'))
await page.keyboard.press('Escape')

// 5. GitHub Pages 公開・共有モーダルからの公開カタログZIP書き出し検証
await page.getByRole('button', { name: /公開・共有/ }).click()
await page.waitForSelector('text=Web公開・データ共有')
const [zipDownload] = await Promise.all([
  page.waitForEvent('download'),
  page.getByRole('button', { name: /ZIPで一括ダウンロード/ }).click(),
])
check('公開用カタログZIPダウンロード成功', (await zipDownload.suggestedFilename()) === 'wood-atlas-catalog.zip')
await page.keyboard.press('Escape')

console.log('\nコンソール警告/エラー:', logs.length ? '\n' + logs.join('\n') : 'なし')
await browser.close()
await viteServer.close()
check('ページエラー(pageerror)が無い', !logs.some((l) => l.startsWith('[pageerror]') || l.includes('unmount a root')))
const failed = results.filter((r) => !r).length
console.log(`\n${results.length - failed}/${results.length} passed`)
process.exit(failed ? 1 : 0)
