import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const JSON_PATH = path.resolve(__dirname, '..', 'tecnico-carga-horaria.json');
const SOURCE_URL = 'https://www.dept.cefetmg.br/ementas-e-programas-das-disciplinas-de-formacao-geral-dos-cursos-de-eptnm-do-cefet-mg/';

function normalizeKey(name) {
  const clean = name
    .replace(/\*/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.includes('ingles')) return 'ingles';
  if (clean.includes('espanhol')) return 'espanhol';
  return clean.replace(/[()]/g, '').trim();
}

function decodeHtml(str) {
  return str
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&aacute;/gi, 'á').replace(/&eacute;/gi, 'é').replace(/&iacute;/gi, 'í')
    .replace(/&oacute;/gi, 'ó').replace(/&uacute;/gi, 'ú').replace(/&ccedil;/gi, 'ç')
    .replace(/&atilde;/gi, 'ã').replace(/&otilde;/gi, 'õ').replace(/&ecirc;/gi, 'ê')
    .replace(/&acirc;/gi, 'â').replace(/&ocirc;/gi, 'ô')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();
}

function parseFormacaoGeral(html) {
  const tableMatch = html.match(/<table[\s\S]*?<\/table>/i);
  if (!tableMatch) throw new Error('Tabela da matriz não encontrada no HTML da DEPT.');

  const rows = [...tableMatch[0].matchAll(/<tr[\s\S]*?<\/tr>/gi)].map(m =>
    [...m[0].matchAll(/<t[dh][\s\S]*?<\/t[dh]>/gi)].map(c => decodeHtml(c[0]))
  );

  const result = {};
  let currentArea = '';

  for (const cells of rows) {
    const joined = cells.join(' ').toUpperCase();
    if (joined.includes('PARTE ESPECÍFICA') || joined.includes('PARTE ESPECIFICA')) break;
    if (cells.length < 5) continue;
    if (joined.includes('CARGA HORÁRIA') || joined.includes('BASE NACIONAL') || joined.includes('PARTE DIVERSIFICADA') || joined.includes('DISCIPLINAS TÉCNICAS')) {
      continue;
    }

    let offset = 0;
    if (/^[A-D]$/.test(cells[0])) {
      currentArea = cells[0];
      offset = 1;
    } else if (cells[0] === '' && cells[1]) {
      offset = 1;
    }

    const nome = (cells[offset] || '').replace(/\s*\*\s*$/, '').trim();
    if (!nome || /^(DISCIPLINA|ÁREA|AREA)$/i.test(nome) || joined.includes('1ª SÉRIE')) continue;

    const s1 = parseInt(cells[offset + 1], 10) || 0;
    const s2 = parseInt(cells[offset + 2], 10) || 0;
    const s3 = parseInt(cells[offset + 3], 10) || 0;
    const totalHa = parseInt(String(cells[offset + 4] || '').replace(/\./g, ''), 10) || 0;
    const totalH = parseInt(String(cells[offset + 5] || '').replace(/\./g, ''), 10) || 0;

    if (totalHa <= 0 || totalH <= 0) {
      throw new Error(`Discrepância nos totais da disciplina "${nome}": totalHa=${totalHa}, totalH=${totalH}`);
    }

    const semanal = {};
    const seriesHa = {};
    if (s1 > 0) { semanal['1'] = s1; seriesHa['1'] = s1 * 40; }
    if (s2 > 0) { semanal['2'] = s2; seriesHa['2'] = s2 * 40; }
    if (s3 > 0) { semanal['3'] = s3; seriesHa['3'] = s3 * 40; }

    const sumHa = Object.values(seriesHa).reduce((a, b) => a + b, 0);
    if (sumHa !== totalHa) {
      throw new Error(`Discrepância na soma anual de "${nome}": calculado ${sumHa} h/a != tabela ${totalHa} h/a`);
    }

    const key = normalizeKey(nome);
    result[key] = { nome, area: currentArea || 'A', seriesHa, semanal, totalHa, totalH };
  }

  const count = Object.keys(result).length;
  if (count < 12) {
    throw new Error(`Número inesperado de disciplinas extraídas (${count} < 12).`);
  }
  return result;
}

async function main() {
  const current = JSON.parse(fs.readFileSync(JSON_PATH, 'utf8'));
  const resp = await fetch(SOURCE_URL, { headers: { 'User-Agent': 'Sigaa-API-webapp-matriz-check/1.0' } });
  if (!resp.ok) throw new Error(`HTTP ${resp.status} ao acessar a página da DEPT.`);
  const html = await resp.text();
  const parsed = parseFormacaoGeral(html);

  const oldStr = JSON.stringify(current.formacaoGeral);
  const newStr = JSON.stringify(parsed);

  if (oldStr === newStr) {
    console.log('STATUS=UNCHANGED');
    return;
  }

  const updated = {
    ...current,
    meta: { ...current.meta, atualizadoEm: new Date().toISOString().slice(0, 10) },
    formacaoGeral: parsed
  };
  fs.writeFileSync(JSON_PATH, JSON.stringify(updated, null, 2) + '\n', 'utf8');
  console.log('STATUS=UPDATED');
}

main().catch(err => {
  console.error(`STATUS=ALERT\nREASON=${err.message}`);
  process.exit(2);
});
