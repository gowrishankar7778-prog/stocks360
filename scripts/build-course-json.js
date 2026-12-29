'use strict';

const fs = require('node:fs');
const path = require('node:path');

const SOURCE_BASE = process.env.COURSE_MD_DIR || 'C:\\Users\\gowri\\Downloads\\stock market course\\MD files';
const OUT_DIR = path.join(__dirname, '..', 'data', 'course');

const UNIT_META = [
  {
    id: 1,
    dir: 'unit 1',
    title: 'Unit 1: Stock Market Foundations & Ecosystem',
    description: 'Economic role of markets, SEBI/NSDL/CDSL, NSE/BSE indices, IPOs, 3-in-1 accounts, T+1 settlement, and beginner traps.'
  },
  {
    id: 2,
    dir: 'unit 2',
    title: 'Unit 2: Terminology, Corporate Actions & Asset Classes',
    description: 'Share capital hierarchy, corporate actions, daily trading terms, fixed income/bonds, commodities, and derivatives/F&O terminology.'
  },
  {
    id: 3,
    dir: 'unit 3',
    title: 'Unit 3: Fundamental Analysis, Financial Statements & Valuation',
    description: 'EIC analysis, Annual Reports, Balance Sheet, P&L, Cash Flow, DuPont ratios, intrinsic valuation, forensics, and AI workflows.'
  },
  {
    id: 4,
    dir: 'unit 4',
    title: 'Unit 4: Technical Analysis, Order Flow & Execution',
    description: 'Market structure, OHLC/candlesticks, support/resistance, volume & delivery VSA, moving averages, oscillators, breakouts, and execution.'
  },
  {
    id: 5,
    dir: 'unit 5',
    title: 'Unit 5: Personal Finance, Mutual Funds, Tax & Estate Planning',
    description: 'Emergency reserves, insurance, passive/active mutual funds, fixed income, retirement, asset allocation, Indian tax, goals, and estate planning.'
  }
];

function cleanTitleFromMd(md, fallbackFilename) {
  const h1 = md.match(/^#\s+(.+)$/m);
  if (h1 && h1[1] && !/STOCKS\s*360\s*\|\s*INVESTOR EDUCATION PROGRAM/i.test(h1[1])) {
    return h1[1]
      .replace(/^Unit\s+\d+\s*[-:—]\s*/i, '')
      .replace(/^Module\s+\d+\.\d+\s*[-:—]\s*/i, '')
      .trim();
  }
  return fallbackFilename
    .replace(/^\d+_/, '')
    .replace(/\.md$/i, '')
    .replace(/_/g, ' ')
    .replace(/\bT1\b/g, 'T+1')
    .replace(/\b3 in 1\b/gi, '3-in-1')
    .trim();
}

function splitMarkdownSections(md) {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  let titleLineIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^#\s+/.test(lines[i])) {
      titleLineIdx = i;
      break;
    }
  }

  const h2Indices = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^##\s+(.+)$/);
    if (m) {
      h2Indices.push({ idx: i, heading: m[1].trim() });
    }
  }

  let objSection = null;
  let vocabSection = null;
  let pracSection = null;
  const mainBlocks = [];

  for (let j = 0; j < h2Indices.length; j++) {
    const cur = h2Indices[j];
    const nextIdx = j + 1 < h2Indices.length ? h2Indices[j + 1].idx : lines.length;
    const rawBody = lines.slice(cur.idx + 1, nextIdx).join('\n').trim();
    const fullBlock = lines.slice(cur.idx, nextIdx).join('\n').trim();

    if (/^(?:\d+\.\s*)?Learning Objectives$/i.test(cur.heading)) {
      objSection = rawBody;
    } else if (/^(?:\d+\.\s*)?(?:Key\s+)?Vocabulary$/i.test(cur.heading)) {
      vocabSection = rawBody;
    } else if (/^(?:\d+\.\s*)?Practice Questions$/i.test(cur.heading)) {
      pracSection = rawBody;
    } else if (!/^UNIT\s+\d+:/i.test(cur.heading)) {
      mainBlocks.push(fullBlock);
    }
  }

  // Capture any intro prose before the first H2 (after H1)
  const firstH2Idx = h2Indices.length > 0 ? h2Indices[0].idx : lines.length;
  const introStart = titleLineIdx >= 0 ? titleLineIdx + 1 : 0;
  const introProse = lines
    .slice(introStart, firstH2Idx)
    .join('\n')
    .replace(/^(?:\*\*Unit\s+\d+.*|\*\*Module\s+\d+.*)$/gim, '')
    .trim();

  const mainContent = [introProse, ...mainBlocks].filter(Boolean).join('\n\n').trim();

  return {
    learningObjectivesMd: objSection || '',
    mainContentMd: mainContent,
    vocabularyMd: vocabSection || '',
    practicalQuestionsMd: pracSection || ''
  };
}

function main() {
  if (!fs.existsSync(SOURCE_BASE)) {
    throw new Error(`Course source directory not found: ${SOURCE_BASE}`);
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const courseIndex = {
    generatedAt: new Date().toISOString(),
    totalUnits: UNIT_META.length,
    totalSubUnits: 0,
    totalWords: 0,
    units: []
  };

  let missingSections = 0;

  for (const unit of UNIT_META) {
    const unitDir = path.join(SOURCE_BASE, unit.dir);
    const files = fs.readdirSync(unitDir).filter((f) => f.endsWith('.md')).sort();
    const subunits = [];
    let unitWords = 0;

    files.forEach((file, idx) => {
      const md = fs.readFileSync(path.join(unitDir, file), 'utf8');
      const words = md.split(/\s+/).filter(Boolean).length;
      unitWords += words;
      const parsed = splitMarkdownSections(md);
      if (!parsed.learningObjectivesMd || !parsed.mainContentMd || !parsed.vocabularyMd || !parsed.practicalQuestionsMd) {
        missingSections++;
        console.warn(`WARN [${unit.dir}/${file}] missing section:`, {
          obj: Boolean(parsed.learningObjectivesMd),
          main: Boolean(parsed.mainContentMd),
          vocab: Boolean(parsed.vocabularyMd),
          prac: Boolean(parsed.practicalQuestionsMd)
        });
      }
      subunits.push({
        id: `${unit.id}.${idx + 1}`,
        order: idx + 1,
        slug: file.replace(/\.md$/i, ''),
        title: cleanTitleFromMd(md, file),
        wordCount: words,
        ...parsed
      });
    });

    const unitOutPath = path.join(OUT_DIR, `unit-${unit.id}.json`);
    let existingQuiz = [];
    if (fs.existsSync(unitOutPath)) {
      try {
        const prev = JSON.parse(fs.readFileSync(unitOutPath, 'utf8'));
        if (Array.isArray(prev.comprehensiveQuiz)) existingQuiz = prev.comprehensiveQuiz;
      } catch (_) {}
    }

    const unitPayload = {
      id: unit.id,
      title: unit.title,
      description: unit.description,
      subUnitCount: subunits.length,
      totalWords: unitWords,
      subunits,
      comprehensiveQuiz: existingQuiz
    };

    fs.writeFileSync(unitOutPath, JSON.stringify(unitPayload), 'utf8');
    const kb = (fs.statSync(unitOutPath).size / 1024).toFixed(1);
    console.log(`OK unit-${unit.id}.json: ${subunits.length} sub-units, ${unitWords} words, quiz=${existingQuiz.length} (${kb} KB)`);

    courseIndex.totalSubUnits += subunits.length;
    courseIndex.totalWords += unitWords;
    courseIndex.units.push({
      id: unit.id,
      title: unit.title,
      description: unit.description,
      subUnitCount: subunits.length,
      totalWords: unitWords,
      quizCount: existingQuiz.length,
      dataFile: `data/course/unit-${unit.id}.json`,
      subunits: subunits.map((s) => ({ id: s.id, title: s.title, wordCount: s.wordCount }))
    });
  }

  fs.writeFileSync(path.join(OUT_DIR, 'index.json'), JSON.stringify(courseIndex, null, 2), 'utf8');
  console.log(`\nDone: ${courseIndex.totalSubUnits} sub-units, ${courseIndex.totalWords} words, missingSections=${missingSections}`);
}

main();
