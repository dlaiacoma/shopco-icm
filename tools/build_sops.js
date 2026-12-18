// Builds the SOP series as Word documents:  node tools/build_sops.js
const fs = require("fs");
const path = require("path");
const {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, ShadingType,
  AlignmentType, LevelFormat, Header, Footer, PageNumber, BorderStyle,
} = require("docx");
const docs = require("./sop_content");

const FONT = "Calibri";
const TABLE_W = 9360; // 6.5in at 1in margins
const BRAND = "1F4E5A";

function cell(text, w, header = false) {
  return new TableCell({
    width: { size: w, type: WidthType.DXA },
    shading: header ? { type: ShadingType.CLEAR, color: "auto", fill: "DCE8EB" } : undefined,
    margins: { top: 60, bottom: 60, left: 100, right: 100 },
    children: [new Paragraph({ children: [new TextRun({ text, bold: header, font: FONT, size: 20 })] })],
  });
}

function table(rows) {
  const n = rows[0].length;
  const widths = n === 2 ? [3120, 6240] : n === 3 ? [2600, 3380, 3380] : [1700, 2900, 2160, 2600];
  return new Table({
    width: { size: TABLE_W, type: WidthType.DXA },
    columnWidths: widths,
    rows: rows.map((r, i) => new TableRow({
      tableHeader: i === 0,
      children: r.map((t, j) => cell(t, widths[j], i === 0)),
    })),
  });
}

function metaTable(d) {
  const rows = [
    ["Document ID", d.id], ["Title", d.title], ["Version", d.version],
    ["Effective date", docs.EFFECTIVE], ["Owner", d.owner || docs.OWNER],
    ["Applies to", "Customer Care Associates (Tier 1), ShopCo Digital Assistant"],
  ];
  const widths = [2400, 6960];
  return new Table({
    width: { size: TABLE_W, type: WidthType.DXA }, columnWidths: widths,
    rows: rows.map(([k, v]) => new TableRow({ children: [cell(k, widths[0], true), cell(v, widths[1])] })),
  });
}

function build(d) {
  const kids = [
    new Paragraph({ style: "Title", children: [new TextRun(`${d.id}  ${d.title}`)] }),
    metaTable(d),
    new Paragraph({ text: "" }),
  ];
  for (const s of d.sections) {
    kids.push(new Paragraph({ style: "Heading1", children: [new TextRun(s.h)] }));
    (s.p || []).forEach(t => kids.push(new Paragraph({ children: [new TextRun(t)] })));
    const numbered = (s.bullets || []).filter(t => /^\d+\.\d+\s/.test(t));
    (s.bullets || []).filter(t => !numbered.includes(t)).forEach(t => kids.push(new Paragraph({
      numbering: { reference: "bullets", level: 0 }, children: [new TextRun(t)] })));
    [...numbered, ...(s.steps || [])].forEach(t => {
      const m = t.match(/^(\d+\.\d+)\s+(.*)$/);
      kids.push(new Paragraph({ indent: { left: 720, hanging: 540 }, spacing: { after: 80 },
        children: m ? [new TextRun({ text: m[1] + "\t", bold: true }), new TextRun(m[2])] : [new TextRun(t)],
        tabStops: [{ type: "left", position: 720 }] }));
    });
    if (s.table) { kids.push(table(s.table)); kids.push(new Paragraph({ text: "" })); }
  }
  kids.push(new Paragraph({ style: "Heading1", children: [new TextRun("Revision history")] }));
  kids.push(table([["Version", "Date", "Change"],
    ...(d.history ?? [{ v: d.version, date: docs.EFFECTIVE, change: "Annual review; endpoints updated to current service APIs" }])
      .map((h) => [h.v, h.date, h.change]),
    ["1.0", "2022-02-15", "Initial release"]]));

  return new Document({
    creator: "ShopCo Customer Care Operations",
    title: `${d.id} ${d.title}`,
    styles: {
      default: { document: { run: { font: FONT, size: 22 }, paragraph: { spacing: { after: 120 } } } },
      paragraphStyles: [
        { id: "Title", name: "Title", basedOn: "Normal", run: { font: FONT, size: 36, bold: true, color: BRAND },
          paragraph: { spacing: { before: 0, after: 200 }, keepNext: true } },
        { id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", quickFormat: true,
          run: { font: FONT, size: 26, bold: true, color: BRAND },
          paragraph: { spacing: { before: 240, after: 100 }, keepNext: true, outlineLevel: 0 } },
      ],
    },
    numbering: { config: [{ reference: "bullets", levels: [{ level: 0, format: LevelFormat.BULLET, text: "\u2022",
      alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 360 } } } }] }] },
    sections: [{
      properties: { page: { size: { width: 12240, height: 15840 },
        margin: { top: 1440, bottom: 1440, left: 1440, right: 1440 } } },
      headers: { default: new Header({ children: [new Paragraph({
        border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: BRAND, space: 4 } },
        children: [new TextRun({ text: `ShopCo Customer Care  |  ${d.id} v${d.version}`, size: 16, color: "666666" })] })] }) },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [
        new TextRun({ text: "Internal. Uncontrolled when printed.   Page ", size: 16, color: "666666" }),
        new TextRun({ children: [PageNumber.CURRENT], size: 16, color: "666666" })] })] }) },
      children: kids,
    }],
  });
}

(async () => {
  const out = path.resolve(__dirname, "..", "sops");
  fs.mkdirSync(out, { recursive: true });
  for (const d of docs) {
    const name = `${d.id} ${d.title.replace(/[:]/g, "").replace(/\s+/g, " ")}.docx`;
    fs.writeFileSync(path.join(out, name), await Packer.toBuffer(build(d)));
    console.log("wrote", name);
  }
})();
