export type ThemeSeedId = 'sage' | 'ocean' | 'amber' | 'lavender' | 'terracotta';
export type ThemeMode = 'system' | 'light' | 'dark';

export interface Md3Tokens {
  primary: string;
  onPrimary: string;
  primaryContainer: string;
  onPrimaryContainer: string;
  secondary: string;
  onSecondary: string;
  secondaryContainer: string;
  onSecondaryContainer: string;
  tertiary: string;
  onTertiary: string;
  tertiaryContainer: string;
  onTertiaryContainer: string;
  surface: string;
  surfaceDim: string;
  surfaceContainerLowest: string;
  surfaceContainerLow: string;
  surfaceContainer: string;
  surfaceContainerHigh: string;
  surfaceContainerHighest: string;
  onSurface: string;
  onSurfaceVariant: string;
  outline: string;
  outlineVariant: string;
  error: string;
  onError: string;
  errorContainer: string;
  onErrorContainer: string;
}

export interface Md3SeedPalette {
  id: ThemeSeedId;
  name: string;
  subtitle: string;
  swatch: string;
  light: Md3Tokens;
  dark: Md3Tokens;
}

export const MD3_PALETTES: Record<ThemeSeedId, Md3SeedPalette> = {
  sage: {
    id: 'sage',
    name: '森语护眼绿',
    subtitle: '推荐 · 低疲劳自然色温',
    swatch: '#2E6B4E',
    light: {
      primary: '#2A6A4C',
      onPrimary: '#FFFFFF',
      primaryContainer: '#AEF2CB',
      onPrimaryContainer: '#002113',
      secondary: '#4E6356',
      onSecondary: '#FFFFFF',
      secondaryContainer: '#D0E8D7',
      onSecondaryContainer: '#0B1F15',
      tertiary: '#3C6472',
      onTertiary: '#FFFFFF',
      tertiaryContainer: '#C0E9FA',
      onTertiaryContainer: '#001F28',
      surface: '#F6FBF4',
      surfaceDim: '#D7DCD5',
      surfaceContainerLowest: '#FFFFFF',
      surfaceContainerLow: '#F0F5EE',
      surfaceContainer: '#EAEFE8',
      surfaceContainerHigh: '#E5EAE3',
      surfaceContainerHighest: '#DFE4DD',
      onSurface: '#181D19',
      onSurfaceVariant: '#414942',
      outline: '#717972',
      outlineVariant: '#C0C9C0',
      error: '#BA1A1A',
      onError: '#FFFFFF',
      errorContainer: '#FFDAD6',
      onErrorContainer: '#410002',
    },
    dark: {
      primary: '#93D5B0',
      onPrimary: '#003822',
      primaryContainer: '#0B5135',
      onPrimaryContainer: '#AEF2CB',
      secondary: '#B4CCBC',
      onSecondary: '#203529',
      secondaryContainer: '#374B3F',
      onSecondaryContainer: '#D0E8D7',
      tertiary: '#A4CDDE',
      onTertiary: '#053543',
      tertiaryContainer: '#234C5A',
      onTertiaryContainer: '#C0E9FA',
      surface: '#101511',
      surfaceDim: '#101511',
      surfaceContainerLowest: '#0B0F0C',
      surfaceContainerLow: '#181D19',
      surfaceContainer: '#1C211D',
      surfaceContainerHigh: '#262B27',
      surfaceContainerHighest: '#313632',
      onSurface: '#DFE4DD',
      onSurfaceVariant: '#C0C9C0',
      outline: '#8B938B',
      outlineVariant: '#414942',
      error: '#FFB4AB',
      onError: '#690005',
      errorContainer: '#93000A',
      onErrorContainer: '#FFDAD6',
    },
  },
  ocean: {
    id: 'ocean',
    name: '晴海微蓝',
    subtitle: '清透冷静专注',
    swatch: '#00677D',
    light: {
      primary: '#00677D',
      onPrimary: '#FFFFFF',
      primaryContainer: '#B3EBFF',
      onPrimaryContainer: '#001F27',
      secondary: '#4B626B',
      onSecondary: '#FFFFFF',
      secondaryContainer: '#CEE7F1',
      onSecondaryContainer: '#071E26',
      tertiary: '#585C7E',
      onTertiary: '#FFFFFF',
      tertiaryContainer: '#DFE0FF',
      onTertiaryContainer: '#151937',
      surface: '#F5FAFC',
      surfaceDim: '#D6DBDD',
      surfaceContainerLowest: '#FFFFFF',
      surfaceContainerLow: '#EFF4F7',
      surfaceContainer: '#E9EFF1',
      surfaceContainerHigh: '#E4E9EC',
      surfaceContainerHighest: '#DEE3E6',
      onSurface: '#171C1E',
      onSurfaceVariant: '#40484C',
      outline: '#70787C',
      outlineVariant: '#BFC8CC',
      error: '#BA1A1A',
      onError: '#FFFFFF',
      errorContainer: '#FFDAD6',
      onErrorContainer: '#410002',
    },
    dark: {
      primary: '#86D1EA',
      onPrimary: '#003642',
      primaryContainer: '#004E5F',
      onPrimaryContainer: '#B3EBFF',
      secondary: '#B2CBD5',
      onSecondary: '#1D333C',
      secondaryContainer: '#344A53',
      onSecondaryContainer: '#CEE7F1',
      tertiary: '#C1C4EB',
      onTertiary: '#2A2E4D',
      tertiaryContainer: '#414465',
      onTertiaryContainer: '#DFE0FF',
      surface: '#0F1416',
      surfaceDim: '#0F1416',
      surfaceContainerLowest: '#0A0F11',
      surfaceContainerLow: '#171C1E',
      surfaceContainer: '#1B2022',
      surfaceContainerHigh: '#252B2D',
      surfaceContainerHighest: '#303638',
      onSurface: '#DEE3E6',
      onSurfaceVariant: '#BFC8CC',
      outline: '#899296',
      outlineVariant: '#40484C',
      error: '#FFB4AB',
      onError: '#690005',
      errorContainer: '#93000A',
      onErrorContainer: '#FFDAD6',
    },
  },
  amber: {
    id: 'amber',
    name: '暖阳琥珀',
    subtitle: '低蓝光夜间护眼',
    swatch: '#855400',
    light: {
      primary: '#855400',
      onPrimary: '#FFFFFF',
      primaryContainer: '#FFDCBA',
      onPrimaryContainer: '#2B1700',
      secondary: '#705B42',
      onSecondary: '#FFFFFF',
      secondaryContainer: '#FBDFBF',
      onSecondaryContainer: '#271906',
      tertiary: '#53643E',
      onTertiary: '#FFFFFF',
      tertiaryContainer: '#D6E9BA',
      onTertiaryContainer: '#121F03',
      surface: '#FFF8F3',
      surfaceDim: '#E3D8CE',
      surfaceContainerLowest: '#FFFFFF',
      surfaceContainerLow: '#FDF2E8',
      surfaceContainer: '#F7ECE2',
      surfaceContainerHigh: '#F1E6DC',
      surfaceContainerHighest: '#EBE1D7',
      onSurface: '#201B16',
      onSurfaceVariant: '#4F453B',
      outline: '#817569',
      outlineVariant: '#D2C4B6',
      error: '#BA1A1A',
      onError: '#FFFFFF',
      errorContainer: '#FFDAD6',
      onErrorContainer: '#410002',
    },
    dark: {
      primary: '#FFB868',
      onPrimary: '#472A00',
      primaryContainer: '#653E00',
      onPrimaryContainer: '#FFDCBA',
      secondary: '#DEC3A4',
      onSecondary: '#3E2D18',
      secondaryContainer: '#56432C',
      onSecondaryContainer: '#FBDFBF',
      tertiary: '#BACDA0',
      onTertiary: '#263514',
      tertiaryContainer: '#3C4C28',
      onTertiaryContainer: '#D6E9BA',
      surface: '#17120E',
      surfaceDim: '#17120E',
      surfaceContainerLowest: '#120D09',
      surfaceContainerLow: '#201B16',
      surfaceContainer: '#241F1A',
      surfaceContainerHigh: '#2F2924',
      surfaceContainerHighest: '#3A342E',
      onSurface: '#EBE1D7',
      onSurfaceVariant: '#D2C4B6',
      outline: '#9B8F82',
      outlineVariant: '#4F453B',
      error: '#FFB4AB',
      onError: '#690005',
      errorContainer: '#93000A',
      onErrorContainer: '#FFDAD6',
    },
  },
  lavender: {
    id: 'lavender',
    name: '经典柔薰紫',
    subtitle: 'Material You 标志配色',
    swatch: '#6750A4',
    light: {
      primary: '#6750A4',
      onPrimary: '#FFFFFF',
      primaryContainer: '#EADDFF',
      onPrimaryContainer: '#21005D',
      secondary: '#625B71',
      onSecondary: '#FFFFFF',
      secondaryContainer: '#E8DEF8',
      onSecondaryContainer: '#1D192B',
      tertiary: '#7D5260',
      onTertiary: '#FFFFFF',
      tertiaryContainer: '#FFD8E4',
      onTertiaryContainer: '#31111D',
      surface: '#FEF7FF',
      surfaceDim: '#DED8E1',
      surfaceContainerLowest: '#FFFFFF',
      surfaceContainerLow: '#F7F2FA',
      surfaceContainer: '#F3EDF7',
      surfaceContainerHigh: '#ECE6F0',
      surfaceContainerHighest: '#E6E0E9',
      onSurface: '#1D1B20',
      onSurfaceVariant: '#49454F',
      outline: '#79747E',
      outlineVariant: '#CAC4D0',
      error: '#B3261E',
      onError: '#FFFFFF',
      errorContainer: '#F9DEDC',
      onErrorContainer: '#410E0B',
    },
    dark: {
      primary: '#D0BCFF',
      onPrimary: '#381E72',
      primaryContainer: '#4F378B',
      onPrimaryContainer: '#EADDFF',
      secondary: '#CCC2DC',
      onSecondary: '#332D41',
      secondaryContainer: '#4A4458',
      onSecondaryContainer: '#E8DEF8',
      tertiary: '#EFB8C8',
      onTertiary: '#492532',
      tertiaryContainer: '#633B48',
      onTertiaryContainer: '#FFD8E4',
      surface: '#141218',
      surfaceDim: '#141218',
      surfaceContainerLowest: '#0F0D13',
      surfaceContainerLow: '#1D1B20',
      surfaceContainer: '#211F26',
      surfaceContainerHigh: '#2B2930',
      surfaceContainerHighest: '#36343B',
      onSurface: '#E6E0E9',
      onSurfaceVariant: '#CAC4D0',
      outline: '#938F99',
      outlineVariant: '#49454F',
      error: '#F2B8B5',
      onError: '#601410',
      errorContainer: '#8C1D18',
      onErrorContainer: '#F9DEDC',
    },
  },
  terracotta: {
    id: 'terracotta',
    name: '微霞陶暖',
    subtitle: '柔和舒缓暖调',
    swatch: '#9C413C',
    light: {
      primary: '#9C413C',
      onPrimary: '#FFFFFF',
      primaryContainer: '#FFDAD6',
      onPrimaryContainer: '#410003',
      secondary: '#775653',
      onSecondary: '#FFFFFF',
      secondaryContainer: '#FFDAD6',
      onSecondaryContainer: '#2C1513',
      tertiary: '#725B2E',
      onTertiary: '#FFFFFF',
      tertiaryContainer: '#FEDFA6',
      onTertiaryContainer: '#261900',
      surface: '#FFF8F7',
      surfaceDim: '#E6D6D4',
      surfaceContainerLowest: '#FFFFFF',
      surfaceContainerLow: '#FFF0EE',
      surfaceContainer: '#FCEAE8',
      surfaceContainerHigh: '#F6E4E2',
      surfaceContainerHighest: '#F0DEDC',
      onSurface: '#231918',
      onSurfaceVariant: '#534341',
      outline: '#857371',
      outlineVariant: '#D8C2BF',
      error: '#BA1A1A',
      onError: '#FFFFFF',
      errorContainer: '#FFDAD6',
      onErrorContainer: '#410002',
    },
    dark: {
      primary: '#FFB3AC',
      onPrimary: '#5F1413',
      primaryContainer: '#7E2B27',
      onPrimaryContainer: '#FFDAD6',
      secondary: '#E7BDB8',
      onSecondary: '#442927',
      secondaryContainer: '#5D3F3C',
      onSecondaryContainer: '#FFDAD6',
      tertiary: '#E1C38C',
      onTertiary: '#402D04',
      tertiaryContainer: '#584419',
      onTertiaryContainer: '#FEDFA6',
      surface: '#1A1110',
      surfaceDim: '#1A1110',
      surfaceContainerLowest: '#140C0B',
      surfaceContainerLow: '#231918',
      surfaceContainer: '#271D1C',
      surfaceContainerHigh: '#322826',
      surfaceContainerHighest: '#3D3231',
      onSurface: '#F0DEDC',
      onSurfaceVariant: '#D8C2BF',
      outline: '#A08C8A',
      outlineVariant: '#534341',
      error: '#FFB4AB',
      onError: '#690005',
      errorContainer: '#93000A',
      onErrorContainer: '#FFDAD6',
    },
  },
};

export function applyMd3Theme(seed: ThemeSeedId, mode: ThemeMode): boolean {
  const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  const isDark = mode === 'dark' || (mode === 'system' && prefersDark);
  const palette = MD3_PALETTES[seed] ?? MD3_PALETTES.sage;
  const tokens = isDark ? palette.dark : palette.light;

  const root = document.documentElement;
  root.dataset.theme = isDark ? 'dark' : 'light';
  root.style.setProperty('--md-primary', tokens.primary);
  root.style.setProperty('--md-on-primary', tokens.onPrimary);
  root.style.setProperty('--md-primary-container', tokens.primaryContainer);
  root.style.setProperty('--md-on-primary-container', tokens.onPrimaryContainer);
  root.style.setProperty('--md-secondary', tokens.secondary);
  root.style.setProperty('--md-on-secondary', tokens.onSecondary);
  root.style.setProperty('--md-secondary-container', tokens.secondaryContainer);
  root.style.setProperty('--md-on-secondary-container', tokens.onSecondaryContainer);
  root.style.setProperty('--md-tertiary', tokens.tertiary);
  root.style.setProperty('--md-on-tertiary', tokens.onTertiary);
  root.style.setProperty('--md-tertiary-container', tokens.tertiaryContainer);
  root.style.setProperty('--md-on-tertiary-container', tokens.onTertiaryContainer);
  root.style.setProperty('--md-surface', tokens.surface);
  root.style.setProperty('--md-surface-dim', tokens.surfaceDim);
  root.style.setProperty('--md-surface-container-lowest', tokens.surfaceContainerLowest);
  root.style.setProperty('--md-surface-container-low', tokens.surfaceContainerLow);
  root.style.setProperty('--md-surface-container', tokens.surfaceContainer);
  root.style.setProperty('--md-surface-container-high', tokens.surfaceContainerHigh);
  root.style.setProperty('--md-surface-container-highest', tokens.surfaceContainerHighest);
  root.style.setProperty('--md-on-surface', tokens.onSurface);
  root.style.setProperty('--md-on-surface-variant', tokens.onSurfaceVariant);
  root.style.setProperty('--md-outline', tokens.outline);
  root.style.setProperty('--md-outline-variant', tokens.outlineVariant);
  root.style.setProperty('--md-error', tokens.error);
  root.style.setProperty('--md-on-error', tokens.onError);
  root.style.setProperty('--md-error-container', tokens.errorContainer);
  root.style.setProperty('--md-on-error-container', tokens.onErrorContainer);

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', tokens.surface);
  }
  return isDark;
}
