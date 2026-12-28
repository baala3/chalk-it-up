/** Finds the formulas in a label. The server has the same rule (src/chalk_it_up/board_script.py). */

export interface Piece {
  text: string
  /** Whether the text is LaTeX. */
  formula: boolean
}

/**
 * A formula is written $...$, $$...$$, \(...\) or \[...\]. As in Markdown, there is no space inside
 * the dollar signs and no digit after them, so "$5 or $10" is money. \$ is always a dollar sign.
 */
const FORMULA =
  /\\\$|\$\$([^$]+)\$\$|\\\((.+?)\\\)|\\\[(.+?)\\\]|\$(?!\s)((?:\\.|[^$\\])+)(?<!\s)\$(?!\d)/g

export function piecesOf(label: string): Piece[] {
  const pieces: Piece[] = []
  const add = (text: string) => {
    const last = pieces.at(-1)
    if (last && !last.formula) last.text += text
    else if (text) pieces.push({ text, formula: false })
  }
  let end = 0
  for (const match of label.matchAll(FORMULA)) {
    add(label.slice(end, match.index))
    const latex = match[1] ?? match[2] ?? match[3] ?? match[4]
    if (latex === undefined) add('$')
    else pieces.push({ text: latex, formula: true })
    end = match.index + match[0].length
  }
  add(label.slice(end))
  return pieces
}
