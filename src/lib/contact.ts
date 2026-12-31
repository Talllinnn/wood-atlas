export type ContactKind = 'mail' | 'url' | 'tel' | 'text'

export interface Contact {
  kind: ContactKind
  value: string
}

/** 「入手先・問い合わせ先」文字列からメール/URL/電話番号を判別 */
export function parseContact(text: string): Contact {
  const mail = text.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/)
  if (mail) return { kind: 'mail', value: mail[0] }
  const url = text.match(/https?:\/\/[^\s]+/)
  if (url) return { kind: 'url', value: url[0] }
  const tel = text.match(/\+?\d[\d-]{8,}\d/)
  if (tel) return { kind: 'tel', value: tel[0] }
  return { kind: 'text', value: text }
}

export function contactHref(c: Contact, woodId: string): string | null {
  switch (c.kind) {
    case 'mail': {
      const subject = encodeURIComponent(`【木材お問い合わせ】${woodId}`)
      const body = encodeURIComponent(`木材 ${woodId} について問い合わせます。\n`)
      return `mailto:${c.value}?subject=${subject}&body=${body}`
    }
    case 'url':
      return c.value
    case 'tel':
      return `tel:${c.value.replace(/-/g, '')}`
    default:
      return null
  }
}

/** "35.68,139.76" 形式なら Google Maps リンクを返す */
export function mapLink(memo: string): string | null {
  const m = memo.match(/(-?\d{1,3}\.\d+)\s*[,，]\s*(-?\d{1,3}\.\d+)/)
  return m ? `https://www.google.com/maps?q=${m[1]},${m[2]}` : null
}
