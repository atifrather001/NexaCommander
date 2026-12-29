import type { Theme } from '@shared/types';

export interface ThemeInfo {
  id: Theme;
  name: string;
  dark: boolean;
  /** Background, panel, text, accent, second accent: for the little preview in Settings. */
  swatch: [string, string, string, string, string];
}

export const THEMES: ThemeInfo[] = [
  { id: 'nexa', name: 'Nexa Dark', dark: true, swatch: ['#080c18', '#0a1020', '#dbe4f7', '#4d8dff', '#ff9d2e'] },
  { id: 'midnight', name: 'Midnight Purple', dark: true, swatch: ['#0d0a1c', '#120e26', '#e4defa', '#9b7bff', '#ff7ac0'] },
  { id: 'emerald', name: 'Nexa Green', dark: true, swatch: ['#070d0a', '#0a130e', '#dcefe2', '#3ddc84', '#c6f135'] },
  { id: 'nord', name: 'Nord', dark: true, swatch: ['#2e3440', '#323946', '#e5e9f0', '#88c0d0', '#ebcb8b'] },
  { id: 'solarized', name: 'Solarized Dark', dark: true, swatch: ['#002b36', '#01313d', '#cfd9d9', '#2aa1e0', '#d9a200'] },
  { id: 'amber', name: 'Amber Terminal', dark: true, swatch: ['#0c0a06', '#110e08', '#ffc66b', '#ffa726', '#ffe082'] },
  { id: 'classic', name: 'Classic Blue (Norton style)', dark: true, swatch: ['#000080', '#0000a8', '#54fcfc', '#fcfc54', '#00a8a8'] },
  { id: 'contrast', name: 'High Contrast', dark: true, swatch: ['#000000', '#000000', '#ffffff', '#ffe600', '#00e5ff'] },
  { id: 'light', name: 'Light', dark: false, swatch: ['#eef1f7', '#ffffff', '#1a2233', '#1f5fe0', '#c96a00'] },
  { id: 'paper', name: 'Paper', dark: false, swatch: ['#f1e9d8', '#fbf6ea', '#3b3226', '#9a5b13', '#2f6f8f'] },
];

const systemDark = (): boolean => window.matchMedia('(prefers-color-scheme: dark)').matches;

/** The theme to show. "system" follows the computer's light or dark setting. */
export const resolveTheme = (theme: Theme): Exclude<Theme, 'system'> => (theme === 'system' ? (systemDark() ? 'nexa' : 'light') : theme);
export const themeIsDark = (theme: Theme): boolean => THEMES.find((t) => t.id === resolveTheme(theme))?.dark ?? true;
