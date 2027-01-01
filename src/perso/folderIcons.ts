/**
 * 0.34.0 — the folder glyphs. The desktop pane stores a codicon NAME on the section
 * (`sections-v1.icon`, its FOLDER_ICONS list); React Native has no codicon font, so each name maps
 * to an Ionicons glyph here. An unknown name draws the plain folder — never a blank face.
 */
const MAP: Record<string, string> = {
  archive: 'archive-outline',
  beaker: 'flask-outline',
  book: 'book-outline',
  briefcase: 'briefcase-outline',
  bug: 'bug-outline',
  calendar: 'calendar-outline',
  camera: 'camera-outline',
  chat: 'chatbubble-ellipses-outline',
  chip: 'hardware-chip-outline',
  cloud: 'cloud-outline',
  code: 'code-slash-outline',
  'comment-discussion': 'chatbubbles-outline',
  dashboard: 'speedometer-outline',
  database: 'server-outline',
  flame: 'flame-outline',
  gear: 'settings-outline',
  gift: 'gift-outline',
  globe: 'globe-outline',
  heart: 'heart-outline',
  home: 'home-outline',
  law: 'scale-outline',
  lightbulb: 'bulb-outline',
  lock: 'lock-closed-outline',
  mail: 'mail-outline',
  map: 'map-outline',
  microscope: 'flask-outline',
  music: 'musical-notes-outline',
  note: 'document-text-outline',
  package: 'cube-outline',
  paintcan: 'color-palette-outline',
  person: 'person-outline',
  'pie-chart': 'pie-chart-outline',
  rocket: 'rocket-outline',
  shield: 'shield-outline',
  star: 'star-outline',
  tag: 'pricetag-outline',
  target: 'locate-outline',
  terminal: 'terminal-outline',
  tools: 'construct-outline',
  trophy: 'trophy-outline',
  zap: 'flash-outline',
};

export function folderIcon(codicon: string | null | undefined): string {
  const name = String(codicon ?? '').trim();
  return MAP[name] ?? 'folder-outline';
}
