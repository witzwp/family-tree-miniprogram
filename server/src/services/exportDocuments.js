/** Real XLSX/PDF family archive documents. No client-supplied archive data. */
const fs = require('fs');
const path = require('path');
const { PassThrough } = require('stream');
const ExcelJS = require('exceljs');
let pdfDocumentPromise;
function loadPdfDocument() {
  if (!pdfDocumentPromise) pdfDocumentPromise = import('pdfkit').then(module => module.default);
  return pdfDocumentPromise;
}

const FONT_PATH = path.join(__dirname, '..', '..', 'assets', 'fonts', 'NotoSansSC-Regular.ttf');
const EXPORT_FIELDS = [
  ['memberId', '成员ID'], ['name', '姓名'], ['gender', '性别'],
  ['birthDate', '出生日期'], ['deathDate', '已故日期'], ['birthplace', '籍贯'],
  ['currentLocation', '现居地'], ['generation', '辈分'], ['bio', '简介'],
];
const CONTACT_FIELDS = [['phone', '手机号'], ['wechatId', '微信号']];

function text(value) { return value === null || value === undefined ? '' : String(value); }
function displayTime(iso) { return iso.replace('T', ' ').replace('Z', ' UTC'); }
function gender(value) { return value === 'male' ? '男' : value === 'female' ? '女' : '未知'; }

function safeFileName(familyName, format, createdAt) {
  const safeName = text(familyName).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 50) || '家族';
  return `${safeName}_家族档案_${createdAt.replace(/[-:]/g, '').replace('T', '_').replace('Z', '')}.${format}`;
}

function relationName(id, memberMap) {
  if (!id) return '';
  const member = memberMap.get(Number(id));
  return member ? `${member.name}（ID:${member.id}）` : `未在当前家族（ID:${id}）`;
}

function serializeMember(row, memberMap, includeContacts) {
  const member = {
    memberId: row.id, name: text(row.name), gender: gender(row.gender),
    birthDate: text(row.birth_date), deathDate: text(row.death_date),
    birthplace: text(row.birthplace), currentLocation: text(row.current_location),
    generation: row.generation, bio: text(row.bio),
    fatherId: row.father_id || '', fatherName: relationName(row.father_id, memberMap),
    motherId: row.mother_id || '', motherName: relationName(row.mother_id, memberMap),
    spouseId: row.spouse_id || '', spouseName: relationName(row.spouse_id, memberMap),
  };
  if (includeContacts) {
    member.phone = text(row.phone);
    member.wechatId = text(row.wechat_id);
  }
  return member;
}

/** Uses an explicit field allowlist rather than serializing whole member rows. */
function getFamilyArchive(db, familyId, includeContacts) {
  const family = db.prepare('SELECT id, name, description FROM families WHERE id = ?').get(familyId);
  if (!family) throw Object.assign(new Error('家族不存在'), { status: 404 });
  const rows = db.prepare(
    `SELECT id, name, gender, birth_date, death_date, birthplace, current_location,
            bio, father_id, mother_id, spouse_id, generation, phone, wechat_id
     FROM members WHERE family_id = ? ORDER BY generation, id`
  ).all(familyId);
  const memberMap = new Map(rows.map(row => [row.id, row]));
  const members = rows.map(row => serializeMember(row, memberMap, includeContacts));
  const children = new Map(rows.map(row => [row.id, []]));
  for (const member of members) {
    for (const [idKey, relation] of [['fatherId', '父亲'], ['motherId', '母亲']]) {
      if (member[idKey] && children.has(member[idKey])) {
        children.get(member[idKey]).push({ id: member.memberId, name: member.name, relation });
      }
    }
  }
  const relations = [];
  for (const member of members) {
    member.children = children.get(member.memberId) || [];
    for (const [idKey, nameKey, type] of [
      ['fatherId', 'fatherName', '父亲'], ['motherId', 'motherName', '母亲'],
      ['spouseId', 'spouseName', '配偶'],
    ]) {
      if (member[idKey]) {
        relations.push({ sourceId: member.memberId, sourceName: member.name,
          relation: type, targetId: member[idKey], targetName: member[nameKey] });
      }
    }
    for (const child of member.children) {
      relations.push({ sourceId: member.memberId, sourceName: member.name,
        relation: `子女（此人为孩子的${child.relation}）`,
        targetId: child.id, targetName: `${child.name}（ID:${child.id}）` });
    }
  }
  return { family, members, relations };
}

function addMetadataRows(sheet, archive, createdAt, includeContacts, label) {
  sheet.addRow([label]);
  sheet.addRow(['家族名称', archive.family.name]);
  sheet.addRow(['导出时间', displayTime(createdAt)]);
  sheet.addRow(['字段说明', '成员ID为稳定数据库成员ID；日期为空表示未填写；未知表示未填写。']);
  sheet.addRow(['隐私范围', includeContacts
    ? '经二次确认包含手机号、微信号；仅限当前家族成员使用，请谨慎转发。'
    : '默认不含手机号、微信号、OpenID、会话令牌及账号/系统字段。']);
  sheet.addRow(['关系说明', '关系行以成员ID关联：源成员的父亲/母亲/配偶，以及从父母字段反向推导的子女。']);
  sheet.addRow([]);
  for (let i = 1; i <= 6; i += 1) sheet.getRow(i).font = { name: '等线', size: 11 };
  sheet.getRow(1).font = { name: '等线', size: 16, bold: true, color: { argb: 'FF8B4513' } };
}

function styleTable(sheet, rowNumber) {
  const row = sheet.getRow(rowNumber);
  row.eachCell(cell => {
    cell.font = { name: '等线', bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF8B4513' } };
    cell.alignment = { vertical: 'middle', wrapText: true };
  });
  row.height = 28;
}

function buildXlsxBuffer(archive, createdAt, includeContacts) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = '家族树';
  workbook.created = new Date(createdAt);
  const fields = EXPORT_FIELDS.concat(includeContacts ? CONTACT_FIELDS : []);
  const membersSheet = workbook.addWorksheet('成员信息', { views: [{ state: 'frozen', ySplit: 8 }] });
  addMetadataRows(membersSheet, archive, createdAt, includeContacts, '家族档案 · 成员信息');
  membersSheet.addRow(fields.map(([, label]) => label));
  styleTable(membersSheet, 8);
  for (const member of archive.members) membersSheet.addRow(fields.map(([key]) => member[key]));
  membersSheet.columns.forEach((column, index) => {
    column.width = [13, 18, 10, 16, 16, 22, 24, 10, 60, 20, 20][index] || 20;
    column.alignment = { vertical: 'top', wrapText: true };
  });
  if (archive.members.length === 0) membersSheet.addRow(['当前家族暂无成员']);

  const relationSheet = workbook.addWorksheet('家庭关系', { views: [{ state: 'frozen', ySplit: 8 }] });
  addMetadataRows(relationSheet, archive, createdAt, includeContacts, '家族档案 · 家庭关系');
  relationSheet.addRow(['源成员ID', '源成员姓名', '关系', '关联成员ID', '关联成员（含ID）']);
  styleTable(relationSheet, 8);
  for (const relation of archive.relations) {
    relationSheet.addRow([relation.sourceId, relation.sourceName, relation.relation,
      relation.targetId, relation.targetName]);
  }
  if (archive.relations.length === 0) relationSheet.addRow(['暂无可追溯的家庭关系']);
  relationSheet.columns = [{ width: 15 }, { width: 22 }, { width: 34 }, { width: 16 }, { width: 38 }];
  return workbook.xlsx.writeBuffer();
}

function pdfText(doc, value, options = {}) {
  const { fontSize, ...textOptions } = options;
  doc.font(FONT_PATH);
  if (fontSize) doc.fontSize(fontSize);
  doc.text(text(value), textOptions);
}

function createPdfPager(doc, familyName, createdAt) {
  let pageNumber = 0;
  const left = 36;
  const top = 36;
  const bottom = 595.28 - 36 - 24;
  function header() {
    doc.font(FONT_PATH).fontSize(15).text(`${familyName} · 家族档案`, left, top, { width: 360, lineBreak: false });
    doc.font(FONT_PATH).fontSize(8).text(`导出时间：${displayTime(createdAt)} · 第 ${pageNumber} 页`,
      450, top + 3, { width: 320, align: 'right', lineBreak: false });
    doc.moveTo(left, top + 25).lineTo(770, top + 25).lineWidth(0.8).strokeColor('#b78e65').stroke();
    doc.y = top + 35;
  }
  function addPage() {
    doc.addPage();
    pageNumber += 1;
    header();
  }
  function newSection(title, explanation) {
    addPage();
    pdfText(doc, title, { fontSize: 14 });
    pdfText(doc, explanation, { fontSize: 9 });
    doc.moveDown(0.3);
  }
  function table(labels, widths, rows) {
    const padding = 4;
    function rowHeight(values) {
      return Math.max(...values.map((value, i) => doc.heightOfString(text(value), {
        width: widths[i] - padding * 2, height: bottom - top, ellipsis: false,
      }))) + padding * 2;
    }
    function drawRow(values, isHeader = false) {
      const height = rowHeight(values);
      if (doc.y + height > bottom) {
        addPage();
        drawRow(labels, true);
      }
      let x = left;
      doc.fontSize(8);
      values.forEach((value, i) => {
        if (isHeader) doc.rect(x, doc.y, widths[i], height).fillAndStroke('#f3e7d8', '#ccbba9');
        else doc.rect(x, doc.y, widths[i], height).lineWidth(0.4).stroke('#dddddd');
        doc.fillColor('#333333');
        const rowY = doc.y;
        doc.text(text(value), x + padding, rowY + padding, {
          width: widths[i] - padding * 2, height: height - padding * 2,
          lineBreak: true, ellipsis: false,
        });
        doc.x = x;
        doc.y = rowY;
        x += widths[i];
      });
      doc.x = left;
      doc.y += height;
    }
    drawRow(labels, true);
    for (const row of rows) drawRow(row);
  }
  return { addPage, newSection, table };
}

async function writePdf(archive, createdAt, includeContacts, stream) {
  const PDFDocument = await loadPdfDocument();
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4', layout: 'landscape', margin: 36, bufferPages: true, autoFirstPage: false,
      info: { Title: `${archive.family.name}家族档案`, Author: '家族树', CreationDate: new Date(createdAt) },
    });
    let settled = false;
    const fail = error => { if (!settled) { settled = true; reject(error); } };
    stream.on('error', fail);
    doc.on('error', fail);
    stream.on('finish', () => { if (!settled) { settled = true; resolve(); } });
    doc.pipe(stream);
    try {
      const pager = createPdfPager(doc, archive.family.name, createdAt);
      pager.newSection('成员基本信息', '成员信息按辈分和稳定ID排序；跨页自动重复表头。');
      pdfText(doc, `成员数量：${archive.members.length}；联系方式：${includeContacts ? '经确认包含，请谨慎转发' : '不包含'}`, { fontSize: 10 });
      pdfText(doc, includeContacts
        ? '隐私说明：本文件包含手机号、微信号；不得包含OpenID、会话令牌等账号/系统字段。'
        : '隐私说明：默认不含手机号、微信号、OpenID、会话令牌及账号/系统字段。', { fontSize: 10 });
      pdfText(doc, '日期为空表示未填写；成员ID为稳定数据库成员ID，可通过ID追溯家庭关系。', { fontSize: 10 });
      doc.moveDown(0.6);
      doc.fontSize(8);
      const labels = EXPORT_FIELDS.map(([, label]) => label).concat(includeContacts ? ['手机号', '微信号'] : []);
      const widths = [46, 64, 35, 64, 64, 76, 80, 40, 230];
      if (includeContacts) { widths[8] = 126; widths.push(70, 74); }
      const memberRows = archive.members.map(member => EXPORT_FIELDS.map(([key]) => text(member[key]) || '未填写')
        .concat(includeContacts ? [member.phone || '未填写', member.wechatId || '未填写'] : []));
      pager.table(labels, widths, memberRows.length ? memberRows : [['当前家族暂无成员', ...Array(labels.length - 1).fill('')]]);

      pager.newSection('家庭关系说明', '每行以稳定成员ID关联；子女关系由成员的父亲/母亲字段反向推导。');
      const relationRows = archive.relations.map(relation => [
        `${relation.sourceName}（ID:${relation.sourceId}）`, relation.relation,
        relation.targetId, relation.targetName,
      ]);
      pager.table(['源成员（ID）', '关系', '关联成员ID', '关联成员（含ID）'], [105, 150, 105, 360],
        relationRows.length ? relationRows : [['暂无可追溯的家庭关系', '', '', '']]);

      const range = doc.bufferedPageRange();
      for (let i = range.start; i < range.start + range.count; i += 1) {
        doc.switchToPage(i);
        const oldBottomMargin = doc.page.margins.bottom;
        doc.page.margins.bottom = 0;
        doc.font(FONT_PATH).fontSize(8).text(
          `${archive.family.name} · 导出时间 ${displayTime(createdAt)} · 第 ${i + 1}/${range.count} 页`,
          doc.page.margins.left, doc.page.height - 24, { width: 400, lineBreak: false });
        doc.page.margins.bottom = oldBottomMargin;
      }
      doc.end();
    } catch (error) {
      doc.destroy();
      fail(error);
    }
  });
}

async function buildPdfBuffer(archive, createdAt, includeContacts, maxBytes = 10 * 1024 * 1024) {
  const stream = new PassThrough();
  const chunks = [];
  let bytes = 0;
  stream.on('data', chunk => {
    bytes += chunk.length;
    if (bytes > maxBytes) stream.destroy(new Error('导出文件超过大小限制'));
    else chunks.push(chunk);
  });
  await writePdf(archive, createdAt, includeContacts, stream);
  return Buffer.concat(chunks);
}

/** Validate the bundled TTF at startup, never rely on an installed system font. */
function validateFont() {
  if (!fs.existsSync(FONT_PATH)) throw new Error('缺少随服务捆绑的中文字体 NotoSansSC-Regular.ttf');
}

module.exports = {
  EXPORT_FIELDS, CONTACT_FIELDS, getFamilyArchive, safeFileName,
  buildXlsxBuffer, buildPdfBuffer, validateFont,
};
