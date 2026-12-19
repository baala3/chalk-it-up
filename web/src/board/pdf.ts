/** Saves the board as a PDF: one page for each diagram, as sharp lines rather than a picture. */

import type { Drawing } from './engine'
import { inflate, type Rect } from './geometry'
import { inkPath } from './ink'

/** A4, in points. */
const SHORT = 595
const LONG = 842
const MARGIN = 36
/** Points for each board unit, at most: a small diagram should not be blown up to fill its page. */
const LARGEST = 0.9
/** Room for what is drawn round the outside of a box. */
const AROUND = 20

export async function boardPdf(
  diagrams: { drawings: Drawing[]; bounds: Rect }[],
  title: string,
): Promise<Blob> {
  // Objects 1 to 3 are the catalogue, the page list and the title; then each page has two
  const pageAt = (i: number) => 4 + 2 * i
  const objects: BlobPart[][] = [
    ['<< /Type /Catalog /Pages 2 0 R >>'],
    [`<< /Type /Pages /Count ${diagrams.length} /Kids [${diagrams.map((_, i) => `${pageAt(i)} 0 R`).join(' ')}] >>`],
    [`<< /Title ${textString(title)} >>`],
  ]
  for (const [i, { drawings, bounds }] of diagrams.entries()) {
    const area = inflate(bounds, AROUND)
    const [width, height] = area.width >= area.height ? [LONG, SHORT] : [SHORT, LONG]
    const scale = Math.min((width - 2 * MARGIN) / area.width, (height - 2 * MARGIN) / area.height, LARGEST)
    const x = (width - area.width * scale) / 2 - area.x * scale
    // PDF measures up from the bottom of the page
    const y = (height + area.height * scale) / 2 + area.y * scale
    const content = await deflate(
      [`${num(scale)} 0 0 ${num(-scale)} ${num(x)} ${num(y)} cm`, ...drawings.map(inkOf)].join('\n'),
    )
    objects.push(
      [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << >> /Contents ${pageAt(i) + 1} 0 R >>`],
      [`<< /Length ${content.byteLength} /Filter /FlateDecode >>\nstream\n`, content, '\nendstream'],
    )
  }

  const parts: BlobPart[] = ['%PDF-1.4\n']
  const starts: number[] = []
  for (const [i, object] of objects.entries()) {
    starts.push(new Blob(parts).size)
    parts.push(`${i + 1} 0 obj\n`, ...object, '\nendobj\n')
  }
  const table = new Blob(parts).size
  const entries = starts.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')
  const size = objects.length + 1
  parts.push(
    `xref\n0 ${size}\n0000000000 65535 f \n${entries}`,
    `trailer\n<< /Size ${size} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${table}\n%%EOF\n`,
  )
  return new Blob(parts, { type: 'application/pdf' })
}

const num = (value: number) => String(Number(value.toFixed(3)))

/** Text in any language, as UTF-16 in hexadecimal. */
function textString(text: string): string {
  const units = Array.from({ length: text.length }, (_, i) => text.charCodeAt(i).toString(16).padStart(4, '0'))
  return `<feff${units.join('')}>`
}

async function deflate(text: string): Promise<ArrayBuffer> {
  return new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer()
}

/** As much of a drawing as the pen has done. */
function inkOf({ colour, parts, inked, opacity }: Drawing): string {
  // Being wiped off
  if (opacity < 1) return ''
  const rgb = [1, 3, 5].map((at) => num(parseInt(colour.slice(at, at + 2), 16) / 255))
  const lines = [`${rgb.join(' ')} rg`]
  let left = inked
  for (const { x, y, strokes } of parts) {
    const ink: string[] = []
    for (const stroke of strokes) {
      if (left <= 1e-6) break
      ink.push(operators(inkPath(stroke, left >= stroke.length - 1e-6 ? Infinity : left)))
      left -= stroke.length
    }
    lines.push(`q 1 0 0 1 ${num(x)} ${num(y)} cm`, ...ink, 'Q')
  }
  return lines.join('\n')
}

/** An ink outline (only M, Q and Z) as PDF operators. PDF has no quadratic curves, only cubic. */
function operators(path: string): string {
  if (!path) return ''
  const out: string[] = []
  let [x, y] = [0, 0]
  for (const [, command, rest] of path.matchAll(/([MQZ])([^MQZ]*)/g)) {
    const at = rest.trim().split(' ').map(Number)
    if (command === 'M') {
      ;[x, y] = at
      out.push(`${num(x)} ${num(y)} m`)
    } else if (command === 'Q') {
      const [cx, cy, toX, toY] = at
      const curve = [x + (2 * (cx - x)) / 3, y + (2 * (cy - y)) / 3, toX + (2 * (cx - toX)) / 3, toY + (2 * (cy - toY)) / 3, toX, toY]
      out.push(`${curve.map(num).join(' ')} c`)
      ;[x, y] = [toX, toY]
    } else {
      out.push('h')
    }
  }
  return [...out, 'f'].join('\n')
}
