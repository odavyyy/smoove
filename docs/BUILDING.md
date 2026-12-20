# Como compilar

## Requisitos

- Windows 10/11 x64
- Node.js 22 ou mais novo (desenvolvido com Node 26 e npm 11)
- Git

Não é preciso instalar FFmpeg: o `ffmpeg-static` traz um executável. Para usar outro, aponte para ele em **Ajustes → Geral → FFmpeg**.

## Passo a passo

```powershell
git clone https://github.com/odavyyy/smoove.git
```
```powershell
cd smoove
```
```powershell
npm install
```

O `postinstall` baixa os dois modelos do MediaPipe (≈480 KB) para `resources/models`. Se a rede falhar nessa hora, rode depois:

```powershell
npm run models
```

> **npm 11 e scripts de instalação.** O npm 11 bloqueia scripts de instalação por padrão. O `package.json` já aprova os três necessários em `allowScripts` (electron, ffmpeg-static, uiohook-napi). Se o Electron não abrir, rode `node node_modules/electron/install.js`.

## Desenvolvimento

```powershell
npm run dev
```

Abre o app com recarga automática do renderer.

## Testes

```powershell
npm run typecheck
```
```powershell
npm test
```
```powershell
npm run test:e2e
```

`test:e2e` compila e roda os testes com o Playwright no app real: exportação, gravação real (**move o ponteiro do mouse por alguns segundos**), dispositivos falsos, travamento e todas as telas. Veja a tabela em [LIMITATIONS.md](LIMITATIONS.md#como-foi-testado).

## Instalador e versão portátil

```powershell
npm run dist
```

Gera em `release/<versão>/`:
- `Smoove-Setup-<versão>.exe`: instalador NSIS (escolhe a pasta e cria atalhos)
- `Smoove-<versão>-portatil.exe`: executável único, sem instalação
- `Smoove-<versão>-win-x64.zip`: a pasta do app compactada (é o que o teste do app empacotado roda)

`npm run pack` gera só a pasta `release/<versão>/win-unpacked` (mais rápido, bom para testar). Para validar o pacote:

```powershell
$env:SMOOVE_EXE = "$PWD\release\0.1.0\win-unpacked\Smoove.exe"; npx playwright test packaged
```

## Build de teste (para quem vai testar em outro hardware)

```powershell
npm run dist:dev
```

Gera `release/<versão>-dev/SmooveDev-<versão>-portatil.exe` e `SmooveDev-<versão>-win-x64.zip`. É o mesmo app com três diferenças:

- se chama **Smoove Dev**, mostra um selo Dev e guarda configurações e logs numa pasta própria, sem misturar com o Smoove normal;
- o log detalhado vem ligado: cada comando do FFmpeg, com tempo e mensagens, vai para o log (no Smoove normal, ligue com a variável `SMOOVE_VERBOSE=1`);
- não gera instalador.

Para quem vai testar (por exemplo, numa placa AMD): abrir o portátil, ir em **Ajustes → Diagnóstico → Testar encoders e gerar relatório** e mandar o `.txt` que aparece em **Abrir pasta do relatório**. Se quiser testar também gravação e exportação, faça uma gravação curta e exporte antes de gerar o relatório: as últimas 300 linhas do log entram no arquivo. Nome de usuário, nome do computador e pasta pessoal são trocados por marcadores; nada é enviado sozinho.

## Botões de download e banner do README

- `node scripts/botoes.mjs`: gera os SVGs de `docs/botoes/` e o bloco de downloads entre `<!-- botoes:inicio -->` e `<!-- botoes:fim -->` nos dois READMEs, com a versão do `package.json` e o tamanho dos arquivos em `release/<versão>/`. Depois de testar os arquivos que vão ser publicados, mude `TESTADO` no script.
- `npx electron scripts/banner.cjs`: gera `docs/banner.png` e `docs/banner.pt-BR.png` a partir de `docs/screenshots/editor.png`.
- As notas da release ficam em `docs/releases/v<versão>.md`; o workflow de release as usa no rascunho.

Os executáveis não são assinados. Para assinar, configure `CSC_LINK` e `CSC_KEY_PASSWORD` (veja a documentação do electron-builder).

## Mudar nome, desenvolvedor e links

Os links apontam para `github.com/odavyyy/smoove`, que ainda não foi criado. A fonte principal é `src/shared/branding.ts` (nome, desenvolvedor, links que aparecem no app). Como algumas ferramentas não leem TypeScript, os mesmos valores aparecem também em:

| Arquivo | Campos |
|---|---|
| `src/shared/branding.ts` | `productName`, `appId`, `developer`, `links` |
| `package.json` | `author`, `homepage`, `repository` |
| `electron-builder.yml` | `appId`, `productName`, `copyright` |
| `LICENSE` | linha de copyright do desenvolvedor (a de moego0 deve ficar como está) |
| `README.md`, `docs/BUILDING.md` | links do repositório e do perfil |

O ícone é `resources/icon.png` (1024×1024).

## Publicar uma versão

O workflow `.github/workflows/release.yml` roda quando uma tag `v*` é enviada ao GitHub. Ele compila, testa e cria um **rascunho** de release com os dois executáveis. Nada é publicado sem alguém revisar o rascunho e publicá-lo manualmente.
