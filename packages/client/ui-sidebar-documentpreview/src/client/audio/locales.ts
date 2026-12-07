/** Locale-owned audio renderer labels and status text. */
export const zh = {
  title: '音频',
  preview: '音频预览：{name}',
  loading: '文档渲染中...',
  failed: '无法播放这个音频',
  unsupported: '音频预览需要完整文件内容',
} satisfies Record<string, string>

/** Audio renderer dictionary keys. */
export type AudioPreviewKey = keyof typeof zh

/** English dictionary with the same keys as the Chinese dictionary. */
export const en = {
  title: 'Audio',
  preview: 'Audio preview: {name}',
  loading: 'Rendering document...',
  failed: 'This audio file could not be played.',
  unsupported: 'Audio preview requires the complete file contents.',
} satisfies Record<AudioPreviewKey, string>

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Audio preview selection, accessible name, and status text. */
    sidebarAudio: AudioPreviewKey
  }
}
