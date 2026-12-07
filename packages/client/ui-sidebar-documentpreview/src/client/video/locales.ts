/** Locale-owned video renderer labels and status text. */
export const zh = {
  title: '视频',
  preview: '视频预览：{name}',
  loading: '文档渲染中...',
  failed: '无法播放这个视频',
  unsupported: '视频预览需要完整文件内容',
} satisfies Record<string, string>

/** Video renderer dictionary keys. */
export type VideoPreviewKey = keyof typeof zh

/** English dictionary with the same keys as the Chinese dictionary. */
export const en = {
  title: 'Video',
  preview: 'Video preview: {name}',
  loading: 'Rendering document...',
  failed: 'This video could not be played.',
  unsupported: 'Video preview requires the complete file contents.',
} satisfies Record<VideoPreviewKey, string>

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Video preview selection, accessible name, and status text. */
    sidebarVideo: VideoPreviewKey
  }
}
