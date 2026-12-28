import katex from 'katex'

import { piecesOf } from './markup'

/** Text in which formulas are shown as such. The browser draws the MathML itself. */
export function Formulas({ children }: { children: string }) {
  return piecesOf(children).map(({ text, formula }, i) =>
    formula ? (
      // KaTeX escapes what it is given, and trusts no links or HTML in it
      <span
        key={i}
        dangerouslySetInnerHTML={{ __html: katex.renderToString(text, { output: 'mathml', throwOnError: false }) }}
      />
    ) : (
      text
    ),
  )
}
