// Gera os botões de download (SVG) e o bloco de downloads no topo dos READMEs.
// A cada versão: gere os executáveis (npm run dist), ajuste TESTADO depois de
// testar os arquivos que vão ser publicados, e rode:  node scripts/botoes.mjs
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const VERSAO = pkg.version;
const DONO = 'odavyyy';
const REPO = 'smoove';

/** Mude para true só depois de testar o arquivo que vai ser publicado. */
const TESTADO = { instalador: false, portatil: false, zip: false };

const ARQUIVOS = {
  instalador: `Smoove-Setup-${VERSAO}.exe`,
  portatil: `Smoove-${VERSAO}-portatil.exe`,
  zip: `Smoove-${VERSAO}-win-x64.zip`,
};
const BASE = `https://github.com/${DONO}/${REPO}/releases/download/v${VERSAO}`;

// tamanho como o GitHub mostra (MiB arredondado), lido da pasta release/
function tamanho(nome) {
  const p = `release/${VERSAO}/${nome}`;
  return existsSync(p) ? `${Math.round(statSync(p).size / 2 ** 20)} MB` : '? MB';
}
const TAM = { instalador: tamanho(ARQUIVOS.instalador), portatil: tamanho(ARQUIVOS.portatil), zip: tamanho(ARQUIVOS.zip) };

const FONTE = 'Segoe UI, -apple-system, Helvetica, Arial, sans-serif';
const SETA = '<g transform="translate(26 20)" fill="none" stroke="CURRENT" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v13"/><path d="M6 11l6 6 6-6"/><path d="M4 22h16"/></g>';

// identidade do Smoove: menta #7cf2c2 sobre fundo escuro #0e0f13
function botao({ titulo, subtitulo, principal }) {
  const fundo = principal
    ? `  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5fe0ad"/><stop offset="1" stop-color="#9af7d3"/></linearGradient></defs>
  <rect x="1" y="1" width="328" height="64" rx="14" fill="url(#g)"/>`
    : `  <rect x="1" y="1" width="328" height="64" rx="14" fill="#15171c" stroke="#7cf2c2" stroke-width="2"/>`;
  const tinta = principal ? '#0b1a14' : '#ffffff';
  const sub = principal ? '#164a37' : '#b9bdc9';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="330" height="66" viewBox="0 0 330 66" role="img" aria-label="${titulo}">
${fundo}
  ${SETA.replace('CURRENT', tinta)}
  <text x="68" y="30" font-family="${FONTE}" font-size="19" font-weight="700" fill="${tinta}">${titulo}</text>
  <text x="68" y="50" font-family="${FONTE}" font-size="13" fill="${sub}">${subtitulo}</text>
</svg>
`;
}

function situacao(pt) {
  const t = Object.entries(TESTADO);
  const nomes = pt ? { instalador: 'o instalador', portatil: 'o portátil', zip: 'o .zip' } : { instalador: 'the installer', portatil: 'the portable', zip: 'the .zip' };
  const nao = t.filter(([, v]) => !v).map(([k]) => nomes[k]);
  if (!nao.length) return pt ? 'arquivos publicados testados' : 'published files tested';
  if (nao.length === t.length) return pt ? 'os arquivos publicados ainda não foram testados' : 'the published files have not been tested yet';
  return pt ? `${nao.join(' e ')} ainda não ${nao.length > 1 ? 'foram testados' : 'foi testado'}` : `${nao.join(' and ')} ${nao.length > 1 ? 'have' : 'has'} not been tested`;
}

const IDIOMAS = [
  {
    readme: 'README.md',
    principal: { arquivo: 'baixar-principal.svg', titulo: 'Baixar para Windows', subtitulo: `Instalador .exe · v${VERSAO} · ${TAM.instalador}`, alt: `Baixar o instalador (v${VERSAO})` },
    secundario: { arquivo: 'baixar-secundario.svg', titulo: 'Baixar versão portátil', subtitulo: `Sem instalação · v${VERSAO} · ${TAM.portatil}`, alt: `Baixar a versão portátil (v${VERSAO})` },
    linha: `Windows 10/11 64 bits (testado só no 11) · sem assinatura digital (<a href="#instalação">veja como instalar</a>) · ${situacao(true)} · <a href="${BASE}/${ARQUIVOS.zip}">.zip, ${TAM.zip}</a> · <a href="../../releases/latest">todas as versões</a>`,
  },
  {
    readme: 'README.en.md',
    principal: { arquivo: 'download-main.svg', titulo: 'Download for Windows', subtitulo: `.exe installer · v${VERSAO} · ${TAM.instalador}`, alt: `Download the installer (v${VERSAO})` },
    secundario: { arquivo: 'download-portable.svg', titulo: 'Download portable', subtitulo: `No installation · v${VERSAO} · ${TAM.portatil}`, alt: `Download the portable version (v${VERSAO})` },
    linha: `Windows 10/11 64-bit (tested on 11 only) · not code-signed (<a href="#install">see how to install</a>) · ${situacao(false)} · <a href="${BASE}/${ARQUIVOS.zip}">.zip, ${TAM.zip}</a> · <a href="../../releases/latest">all versions</a>`,
  },
];

mkdirSync('docs/botoes', { recursive: true });

for (const [arquivo, texto] of [['idioma-english.svg', 'Read in English'], ['idioma-portugues.svg', 'Ler em Português']]) {
  writeFileSync(`docs/botoes/${arquivo}`, `<svg xmlns="http://www.w3.org/2000/svg" width="190" height="40" viewBox="0 0 190 40" role="img" aria-label="${texto}">
  <rect x="1" y="1" width="188" height="38" rx="10" fill="#15171c" stroke="#7cf2c2" stroke-width="2"/>
  <g transform="translate(15 10)" fill="none" stroke="#ffffff" stroke-width="1.6"><circle cx="10" cy="10" r="9"/><ellipse cx="10" cy="10" rx="4" ry="9"/><path d="M1 10h18"/></g>
  <text x="108" y="25" text-anchor="middle" font-family="${FONTE}" font-size="14" font-weight="700" fill="#ffffff">${texto}</text>
</svg>
`);
}

for (const idioma of IDIOMAS) {
  writeFileSync(`docs/botoes/${idioma.principal.arquivo}`, botao({ ...idioma.principal, principal: true }));
  writeFileSync(`docs/botoes/${idioma.secundario.arquivo}`, botao({ ...idioma.secundario, principal: false }));
  const bloco = `<!-- botoes:inicio (gerado por scripts/botoes.mjs) -->
<p align="center">
  <a href="${BASE}/${ARQUIVOS.instalador}"><img src="docs/botoes/${idioma.principal.arquivo}" alt="${idioma.principal.alt}" width="330"></a>
  &nbsp;&nbsp;
  <a href="${BASE}/${ARQUIVOS.portatil}"><img src="docs/botoes/${idioma.secundario.arquivo}" alt="${idioma.secundario.alt}" width="330"></a>
</p>

<p align="center">
  ${idioma.linha}
</p>
<!-- botoes:fim -->`;
  if (!existsSync(idioma.readme)) { console.warn(`${idioma.readme} não existe; bloco não inserido`); continue; }
  const texto = readFileSync(idioma.readme, 'utf8');
  const novo = texto.replace(/<!-- botoes:inicio[\s\S]*?<!-- botoes:fim -->/, bloco);
  if (novo === texto && !texto.includes('<!-- botoes:inicio')) console.warn(`${idioma.readme}: marcadores não encontrados`);
  writeFileSync(idioma.readme, novo);
}
console.log('botões gerados', TAM);
