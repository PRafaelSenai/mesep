import { PDFDocument, StandardFonts, degrees, rgb } from "pdf-lib";

export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export interface DatePosition {
  pageIndex: number;
  x: number;
  y: number;
  width: number;
}

export interface StampInfo {
  nome: string;
  cargo: string;
  data: string;
  hashShort: string;
  datePositions?: DatePosition[];
}

// Marca d'água discreta de APROVADO em todas as páginas
export async function stampPdf(pdfBytes: ArrayBuffer, info: StampInfo): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(pdfBytes);
  const font = await pdf.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdf.embedFont(StandardFonts.Helvetica);
  const green = rgb(39 / 255, 80 / 255, 10 / 255);
  const white = rgb(1, 1, 1);
  const pages = pdf.getPages();

  for (const page of pages) {
    const { width, height } = page.getSize();

    // Marca d'água diagonal central, bem discreta
    page.drawText("APROVADO", {
      x: width / 2 - 180,
      y: height / 2 - 40,
      size: 80,
      font,
      color: green,
      opacity: 0.08,
      rotate: degrees(45),
    });

    // Rodapé discreto com assinatura digital
    const footer = `Aprovado por ${info.nome} - ${info.cargo} | SENAI | ${info.data} | SHA-256:${info.hashShort}`;
    page.drawText(footer, {
      x: 30,
      y: 18,
      size: 7,
      font: fontRegular,
      color: green,
      opacity: 0.55,
    });
  }

  // Preenche os campos DD/MM na tabela do PDF com a data real
  if (info.datePositions && info.datePositions.length > 0) {
    for (const pos of info.datePositions) {
      const page = pages[pos.pageIndex];
      if (!page) continue;
      const coverWidth = Math.max(pos.width + 6, 70);
      // Cobre o placeholder com retângulo branco
      page.drawRectangle({
        x: pos.x - 1,
        y: pos.y - 3,
        width: coverWidth,
        height: 13,
        color: white,
        opacity: 1,
      });
      // Escreve a data real no lugar
      page.drawText(info.data, {
        x: pos.x,
        y: pos.y,
        size: 9,
        font: fontRegular,
        color: rgb(0, 0, 0),
      });
    }
  }

  return pdf.save();
}


// Marca d'água discreta de DEVOLVIDO em todas as páginas
export async function stampPdfDevolvido(pdfBytes: ArrayBuffer, motivo: string, data: string): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(pdfBytes);
  const font = await pdf.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdf.embedFont(StandardFonts.Helvetica);
  const red = rgb(176 / 255, 32 / 255, 32 / 255);

  for (const page of pdf.getPages()) {
    const { width, height } = page.getSize();

    page.drawText("DEVOLVIDO", {
      x: width / 2 - 200,
      y: height / 2 - 40,
      size: 80,
      font,
      color: red,
      opacity: 0.1,
      rotate: degrees(45),
    });

    const footer = `Devolvido em ${data} | Motivo: ${motivo}`;
    page.drawText(footer.slice(0, 180), {
      x: 30,
      y: 18,
      size: 7,
      font: fontRegular,
      color: red,
      opacity: 0.6,
    });
  }
  return pdf.save();
}
