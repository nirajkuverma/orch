/**
 * Self-contained fixture generators for the M3 ingestion acceptance tests.
 * Everything is built in memory so the repo carries no opaque binaries:
 *   - a multi-page text PDF (real PDF content streams, extractable by pdf.js)
 *   - a password-protected PDF (RC4 standard security handler, rev 2)
 *   - a DOCX with headings + a table (a hand-built OOXML .docx zip)
 *   - a 2-sheet XLSX (via SheetJS), plus trivial Markdown and plain text.
 */
import { createHash } from 'node:crypto';
import * as XLSX from 'xlsx';

// ----------------------------------------------------------------------------
// ZIP (store / no compression) — enough for a .docx package.
// ----------------------------------------------------------------------------
function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i]!;
    for (let j = 0; j < 8; j++) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

interface ZipEntry {
  name: string;
  data: Buffer;
}

function makeZip(entries: ZipEntry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const crc = crc32(e.data);
    const size = e.data.length;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0, 6); // flags
    local.writeUInt16LE(0, 8); // method: store
    local.writeUInt16LE(0, 10); // modtime
    local.writeUInt16LE(0, 12); // moddate
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(size, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28); // extra len
    locals.push(local, name, e.data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(0, 8); // flags
    central.writeUInt16LE(0, 10); // method
    central.writeUInt16LE(0, 12); // modtime
    central.writeUInt16LE(0, 14); // moddate
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(size, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30); // extra len
    central.writeUInt16LE(0, 32); // comment len
    central.writeUInt16LE(0, 34); // disk number
    central.writeUInt16LE(0, 36); // internal attrs
    central.writeUInt32LE(0, 38); // external attrs
    central.writeUInt32LE(offset, 42); // local header offset
    centrals.push(central, name);

    offset += local.length + name.length + e.data.length;
  }

  const centralBuf = Buffer.concat(centrals);
  const centralSize = centralBuf.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4); // disk
  eocd.writeUInt16LE(0, 6); // cd start disk
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // comment len

  return Buffer.concat([...locals, centralBuf, eocd]);
}

// ----------------------------------------------------------------------------
// DOCX: headings + a paragraph + a 2x2 table.
// ----------------------------------------------------------------------------
export function makeDocx(): Buffer {
  const u = (s: string): string => s;
  const document = u(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:body>
<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Pricing Policy</w:t></w:r></w:p>
<w:p><w:r><w:t>This document explains the pricing policy for every plan we offer to customers.</w:t></w:r></w:p>
<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Plans</w:t></w:r></w:p>
<w:tbl>
<w:tr><w:tc><w:p><w:r><w:t>Plan</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Price</w:t></w:r></w:p></w:tc></w:tr>
<w:tr><w:tc><w:p><w:r><w:t>Business</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>99 USD per month</w:t></w:r></w:p></w:tc></w:tr>
<w:tr><w:tc><w:p><w:r><w:t>Enterprise</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>299 USD per month</w:t></w:r></w:p></w:tc></w:tr>
</w:tbl>
</w:body></w:document>`);

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  return makeZip([
    { name: '[Content_Types].xml', data: Buffer.from(contentTypes, 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(rels, 'utf8') },
    { name: 'word/document.xml', data: Buffer.from(document, 'utf8') },
  ]);
}

// ----------------------------------------------------------------------------
// XLSX: two sheets.
// ----------------------------------------------------------------------------
export function makeXlsx(): Buffer {
  const wb = XLSX.utils.book_new();
  const planRows: string[][] = [['Plan', 'Price', 'Seats', 'Notes']];
  for (let i = 1; i <= 24; i++) {
    planRows.push([
      `Plan number ${i}`,
      `${i * 10} USD per month billed annually`,
      String(i * 5),
      `This plan is suitable for teams of roughly ${i * 5} people.`,
    ]);
  }
  const regionRows: string[][] = [['Region', 'Currency', 'Notes']];
  for (let i = 1; i <= 20; i++) {
    regionRows.push([
      `Region ${i}`,
      i % 2 ? 'USD' : 'EUR',
      `Sales territory ${i} covering several countries and time zones.`,
    ]);
  }
  const plans = XLSX.utils.aoa_to_sheet(planRows);
  const regions = XLSX.utils.aoa_to_sheet(regionRows);
  XLSX.utils.book_append_sheet(wb, plans, 'Plans');
  XLSX.utils.book_append_sheet(wb, regions, 'Regions');
  const out = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  return out;
}

export function makeMarkdown(): Buffer {
  return Buffer.from(
    `# Support Policy

Our support team answers within one business day.

## Refunds

Refunds are available within 30 days of purchase for the Business plan.
`,
    'utf8',
  );
}

export function makeText(): Buffer {
  return Buffer.from(
    'Welcome to the knowledge base. This plain text file describes how the ' +
      'orchestrator ingests documents and makes them searchable.\n',
    'utf8',
  );
}

// ----------------------------------------------------------------------------
// PDF assembler.
// ----------------------------------------------------------------------------
function assemblePdf(objBodies: Buffer[], trailerExtra: string): Buffer {
  const header = Buffer.from('%PDF-1.4\n%\xff\xff\xff\xff\n', 'latin1');
  let body = header;
  const offsets: number[] = [];
  objBodies.forEach((b, i) => {
    offsets.push(body.length);
    const n = i + 1;
    body = Buffer.concat([
      body,
      Buffer.from(`${n} 0 obj\n`, 'latin1'),
      b,
      Buffer.from('\nendobj\n', 'latin1'),
    ]);
  });
  const xrefOffset = body.length;
  const count = objBodies.length + 1;
  let xref = `xref\n0 ${count}\n0000000000 65535 f \n`;
  for (const off of offsets) xref += `${String(off).padStart(10, '0')} 00000 n \n`;
  const trailer = `trailer\n<</Size ${count}/Root 1 0 R${trailerExtra}>>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.concat([body, Buffer.from(xref, 'latin1'), Buffer.from(trailer, 'latin1')]);
}

function streamObj(dict: string, data: Buffer): Buffer {
  return Buffer.concat([
    Buffer.from(`<<${dict}/Length ${data.length}>>\nstream\n`, 'latin1'),
    data,
    Buffer.from('\nendstream', 'latin1'),
  ]);
}

/** A multi-page PDF with one line of extractable text per page. */
export function makeTextPdf(pages: string[]): Buffer {
  // Object layout: 1 Catalog, 2 Pages, then per page [Page, Contents], last Font.
  const fontObjNum = 3 + pages.length * 2;
  const kids = pages.map((_, i) => `${3 + i * 2} 0 R`).join(' ');
  const objs: Buffer[] = [];
  objs.push(Buffer.from('<</Type/Catalog/Pages 2 0 R>>', 'latin1'));
  objs.push(Buffer.from(`<</Type/Pages/Kids[${kids}]/Count ${pages.length}>>`, 'latin1'));
  pages.forEach((text, i) => {
    const pageNum = 3 + i * 2;
    const contentNum = pageNum + 1;
    objs.push(
      Buffer.from(
        `<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]` +
          `/Resources<</Font<</F1 ${fontObjNum} 0 R>>>>/Contents ${contentNum} 0 R>>`,
        'latin1',
      ),
    );
    const escaped = text.replace(/([()\\])/g, '\\$1');
    const stream = Buffer.from(`BT /F1 24 Tf 72 700 Td (${escaped}) Tj ET`, 'latin1');
    objs.push(streamObj('', stream));
  });
  objs.push(Buffer.from('<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>', 'latin1'));
  return assemblePdf(objs, '');
}

// --- RC4 standard security handler (revision 2, 40-bit) --------------------
const PAD = Buffer.from([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

function md5(buf: Buffer): Buffer {
  return createHash('md5').update(buf).digest();
}

function rc4(key: Buffer, data: Buffer): Buffer {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + s[i]! + key[i % key.length]!) & 0xff;
    [s[i], s[j]] = [s[j]!, s[i]!];
  }
  const out = Buffer.alloc(data.length);
  let a = 0;
  let b = 0;
  for (let i = 0; i < data.length; i++) {
    a = (a + 1) & 0xff;
    b = (b + s[a]!) & 0xff;
    [s[a], s[b]] = [s[b]!, s[a]!];
    out[i] = data[i]! ^ s[(s[a]! + s[b]!) & 0xff]!;
  }
  return out;
}

function padPassword(pw: Buffer): Buffer {
  const out = Buffer.alloc(32);
  const n = Math.min(pw.length, 32);
  pw.copy(out, 0, 0, n);
  PAD.copy(out, n, 0, 32 - n);
  return out;
}

/** A PDF locked with a non-empty user password → pdf.js throws for empty pw. */
export function makeEncryptedPdf(userPassword = 'secret'): Buffer {
  const n = 5; // 40-bit key length
  const P = -44;
  const id = Buffer.from('0123456789abcdef', 'latin1'); // 16 bytes
  const userPw = Buffer.from(userPassword, 'latin1');
  const ownerPw = Buffer.from('owner', 'latin1');

  // Algorithm 3 — owner key / O entry.
  const ownerKey = md5(padPassword(ownerPw)).subarray(0, n);
  const O = rc4(ownerKey, padPassword(userPw));

  // Algorithm 2 — file encryption key.
  const pBuf = Buffer.alloc(4);
  pBuf.writeInt32LE(P, 0);
  const encKey = md5(Buffer.concat([padPassword(userPw), O, pBuf, id])).subarray(0, n);

  // Algorithm 4 — U entry (rev 2).
  const U = rc4(encKey, PAD);

  // Per-object key for object 4 (the content stream).
  const objExt = Buffer.concat([encKey, Buffer.from([4, 0, 0]), Buffer.from([0, 0])]);
  const objKey = md5(objExt).subarray(0, Math.min(n + 5, 16));
  const content = Buffer.from('BT /F1 24 Tf 72 700 Td (Locked secret text.) Tj ET', 'latin1');
  const encContent = rc4(objKey, content);

  const hex = (b: Buffer): string => b.toString('hex');
  const objs: Buffer[] = [];
  objs.push(Buffer.from('<</Type/Catalog/Pages 2 0 R>>', 'latin1')); // 1
  objs.push(Buffer.from('<</Type/Pages/Kids[3 0 R]/Count 1>>', 'latin1')); // 2
  objs.push(
    Buffer.from(
      '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 5 0 R>>>>/Contents 4 0 R>>',
      'latin1',
    ),
  ); // 3
  objs.push(streamObj('', encContent)); // 4
  objs.push(Buffer.from('<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>', 'latin1')); // 5
  objs.push(
    Buffer.from(`<</Filter/Standard/V 1/R 2/O<${hex(O)}>/U<${hex(U)}>/P ${P}>>`, 'latin1'),
  ); // 6 — Encrypt dict

  const trailerExtra = `/Encrypt 6 0 R/ID[<${hex(id)}><${hex(id)}>]`;
  return assemblePdf(objs, trailerExtra);
}
