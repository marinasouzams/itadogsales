import type { jsPDF } from 'jspdf'

/** Desenha as observações do pedido na folha de separação: faixa vermelha de
 *  atenção + texto grande em fundo amarelo. A faixa escura e a moldura mantêm o
 *  destaque mesmo em impressora preto e branco. Retorna o Y final do quadro. */
export function drawSeparationNotes(doc: jsPDF, notes: string, x: number, y: number, width: number): number {
  const SIZE = 13
  const LINE = SIZE * 0.352778 * 1.2   // altura da linha em mm
  const PAD = 3
  const STRIP = 7
  const RED: [number, number, number] = [185, 28, 28]

  const text = notes.split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n')
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(SIZE)
  const lines = doc.splitTextToSize(text, width - PAD * 2) as string[]
  const bodyH = lines.length * LINE + PAD * 1.6

  doc.setFillColor(255, 243, 163)
  doc.rect(x, y + STRIP, width, bodyH, 'F')
  doc.setFillColor(...RED)
  doc.rect(x, y, width, STRIP, 'F')
  doc.setDrawColor(...RED)
  doc.setLineWidth(0.8)
  doc.rect(x, y, width, STRIP + bodyH, 'S')

  doc.setFontSize(11)
  doc.setTextColor(255)
  doc.text('ATENÇÃO: OBSERVAÇÕES DO PEDIDO', x + PAD, y + STRIP / 2 + 11 * 0.125)

  doc.setFontSize(SIZE)
  doc.setTextColor(15)
  doc.text(lines, x + PAD, y + STRIP + PAD * 0.8 + SIZE * 0.28, { lineHeightFactor: 1.2 })

  doc.setFont('helvetica', 'normal')
  doc.setTextColor(20)
  return y + STRIP + bodyH
}
