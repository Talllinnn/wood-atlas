import { chromium } from 'playwright-core'
import path from 'node:path'

const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
})
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
await page.goto('http://localhost:5173/')
await page.waitForSelector('img[alt^="木材"]', { timeout: 30000 })

// 木材を2つ設計リストに追加
const addButtons = page.locator('main button[title="設計リストに追加"]')
if (await addButtons.count() >= 2) {
  await addButtons.nth(0).click()
  await page.waitForTimeout(300)
  await addButtons.nth(1).click()
  await page.waitForTimeout(300)
}

// 木材詳細モーダルを開く
await page.locator('img[alt^="木材"]').first().click()
await page.waitForSelector('[role="dialog"] canvas', { timeout: 30000 })
await page.waitForTimeout(1500)
await page.screenshot({ path: 'e2e/shots/new-viewer-modal.png' })
await page.keyboard.press('Escape')

// 簡易設計シミュレータータブへ
await page.getByRole('tab', { name: /簡易設計/ }).click()
await page.waitForSelector('canvas', { timeout: 30000 })
await page.waitForTimeout(1500)
await page.screenshot({ path: 'e2e/shots/new-simulator-page.png' })

await browser.close()