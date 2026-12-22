/**
 * Single source of truth for product identity. Change the name, developer,
 * links or palette here; the UI, window titles, exports metadata, About page
 * and build config read from this file (electron-builder.yml mirrors appId /
 * productName — keep them in step, see docs/BUILDING.md).
 */
export const BRANDING = {
  productName: 'Smoove',
  tagline: 'Gravação de tela com zoom inteligente, cursor fluido e câmera que acompanha você.',
  version: '0.1.2',
  appId: 'io.github.odavyyy.smoove',
  developer: {
    name: 'oDavyy',
    url: 'https://github.com/odavyyy',
  },
  links: {
    repository: 'https://github.com/odavyyy/smoove',
    issues: 'https://github.com/odavyyy/smoove/issues',
    releases: 'https://github.com/odavyyy/smoove/releases',
  },
  credits: {
    derivedFrom: { name: 'Mouse Studio', author: 'moego0', url: 'https://github.com/moego0/Mouse-Studio', license: 'MIT' },
  },
  /** UI palette. Applied to CSS custom properties at startup (renderer/app/main.ts). */
  colors: {
    accent: '#7CF2C2',
    accentStrong: '#3EE0A6',
    record: '#FF5A6E',
    bg: '#0E0F13',
  },
  /** Folder name under the user's Documents for projects. */
  projectsFolderName: 'Smoove',
} as const;

export type Branding = typeof BRANDING;
