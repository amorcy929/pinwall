import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');

/**
 * `pnpm --filter @pinwall/pdf-viewer build`, with its output shown only when it fails. The server
 * answers a PDF loaded in a frame with the viewer, from that build, so a suite that opens one
 * builds it first.
 */
export function buildPdfViewer(): void {
  try {
    execFileSync('pnpm', ['--filter', '@pinwall/pdf-viewer', 'build'], {
      cwd: REPO_ROOT,
      stdio: 'pipe',
    });
  } catch (error) {
    const { stdout, stderr } = error as { stdout?: Buffer; stderr?: Buffer };
    throw new Error(`The PDF viewer did not build:\n${stdout ?? ''}${stderr ?? ''}`, {
      cause: error,
    });
  }
}

/** One page of `makePdf`: a line of Latin text, or of Chinese text (`cjk`). */
export interface PdfPage {
  text: string;
  cjk?: boolean;
}

/** `text` as a PDF literal string: backslashes and parentheses escaped. */
const literal = (text: string) => `(${text.replace(/[\\()]/g, (c) => `\\${c}`)})`;

/** `text` as UTF-16BE, in a PDF hex string: the codes of the UniGB-UCS2-H character map. */
const ucs2 = (text: string) => `<${Buffer.from(text, 'utf16le').swap16().toString('hex')}>`;

/**
 * A small, valid PDF of `pages`, one line of text each, written by hand so a test knows exactly
 * what it holds. Latin text is set in Helvetica, one of the standard fonts, which a PDF does not
 * embed. Chinese text is set in STSong-Light through the UniGB-UCS2-H character map, also not
 * embedded: PDF.js needs Pinwall's copy of the packed character maps to read it at all.
 */
export function makePdf(pages: readonly PdfPage[]): Buffer {
  const objects: string[] = [];
  const add = (body: string) => objects.push(body);
  // 1: catalog, 2: page tree, 3: Helvetica, 4: the CID font, 5: the Chinese font; then pages.
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add('');
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  add(
    '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light ' +
      '/CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 2 >> /DW 1000 >>',
  );
  add(
    '<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light-UniGB-UCS2-H ' +
      '/Encoding /UniGB-UCS2-H /DescendantFonts [4 0 R] >>',
  );
  const kids: number[] = [];
  for (const page of pages) {
    const draw = page.cjk
      ? `BT /F2 32 Tf 72 680 Td ${ucs2(page.text)} Tj ET`
      : `BT /F1 24 Tf 72 700 Td ${literal(page.text)} Tj ET`;
    const content = add(`<< /Length ${Buffer.byteLength(draw)} >>\nstream\n${draw}\nendstream`);
    kids.push(
      add(
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ' +
          `/Resources << /Font << /F1 3 0 R /F2 5 0 R >> >> /Contents ${content} 0 R >>`,
      ),
    );
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;

  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const at of offsets) out += `${String(at).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
