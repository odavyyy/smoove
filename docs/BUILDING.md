# Como compilar

## Requisitos

- Windows 10/11 x64
- Node.js 22 ou mais novo (desenvolvido com Node 26 e npm 11)
- Git

Não é preciso instalar FFmpeg: o `ffmpeg-static` traz um executável. Para usar outro, aponte para ele em **Ajustes → Geral → FFmpeg**.

## Passo a passo

```powershell
git clone https://github.com/oDavyy/smoove.git   # link provisório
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
- `Smoove-<versão>-setup-x64.exe`: instalador NSIS (escolhe a pasta e cria atalhos)
- `Smoove-<versão>-portable.exe`: executável único, sem instalação

`npm run pack` gera só a pasta `release/<versão>/win-unpacked` (mais rápido, bom para testar). Para validar o pacote:

```powershell
$env:SMOOVE_EXE = "$PWD\release\0.1.0\win-unpacked\Smoove.exe"; npx playwright test packaged
```

Os executáveis não são assinados. Para assinar, configure `CSC_LINK` e `CSC_KEY_PASSWORD` (veja a documentação do electron-builder).

## Mudar nome, desenvolvedor e links

Os links para `github.com/oDavyy/smoove` são **provisórios**: o repositório ainda não existe. A fonte principal é `src/shared/branding.ts` (nome, desenvolvedor, links que aparecem no app). Como algumas ferramentas não leem TypeScript, os mesmos valores aparecem também em:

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
