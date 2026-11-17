<script setup lang="ts">
/** Line icons of direction A (inline SVG, inherited color). */
export type IconName =
  | 'board'
  | 'question'
  | 'runs'
  | 'folder'
  | 'settings'
  | 'gear'
  | 'panel-collapse'
  | 'panel-expand'
  | 'chevrons'
  | 'lock'
  | 'check'
  | 'chevron-down'
  | 'chevron-left'
  | 'chevron-right'
  | 'search'
  | 'plus'
  | 'bolt'
  | 'qr'
  | 'send'
  | 'grip'
  | 'external'
  | 'stop'
  | 'calendar'
  | 'chat'
  | 'close'
  | 'trash'
  | 'refresh'
  | 'monitor'
  | 'phone'
  | 'play'
  | 'pencil'
  | 'more'
  | 'pin'
  | 'copy'
  | 'undo'
  | 'arrow-up'
  | 'arrow-right'
  | 'arrow-left'
  | 'file'
  | 'archive'
  | 'server'
  | 'chart'
  | 'users'

withDefaults(defineProps<{ name: IconName; size?: number; strokeWidth?: number }>(), {
  size: 22,
  strokeWidth: 1.75,
})
</script>

<template>
  <svg
    aria-hidden="true"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    :stroke-width="strokeWidth"
    stroke-linecap="round"
    stroke-linejoin="round"
  >
    <template v-if="name === 'board'">
      <rect x="3" y="4" width="5" height="16" rx="1" />
      <rect x="10" y="4" width="5" height="10" rx="1" />
      <rect x="17" y="4" width="4" height="13" rx="1" />
    </template>
    <path v-else-if="name === 'question'" d="M4 5h16v11H9l-5 4z" />
    <template v-else-if="name === 'runs'">
      <path d="M4 6l5 6-5 6" />
      <path d="M12 18h8" />
    </template>
    <path
      v-else-if="name === 'folder'"
      d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"
    />
    <template v-else-if="name === 'settings'">
      <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </template>
    <path v-else-if="name === 'chevron-down'" d="M6 9l6 6 6-6" />
    <path v-else-if="name === 'chevron-left'" d="M15 6l-6 6 6 6" />
    <path v-else-if="name === 'chevron-right'" d="M9 6l6 6-6 6" />
    <template v-else-if="name === 'search'">
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-3.5-3.5" />
    </template>
    <path v-else-if="name === 'plus'" d="M12 5v14M5 12h14" />
    <path v-else-if="name === 'bolt'" d="M13 3L4 14h7l-1 7 9-11h-7z" />
    <template v-else-if="name === 'qr'">
      <rect x="3" y="3" width="7" height="7" />
      <rect x="14" y="3" width="7" height="7" />
      <rect x="3" y="14" width="7" height="7" />
      <path d="M14 14h3v3h-3zM18 18h3v3h-3z" />
    </template>
    <path v-else-if="name === 'send'" d="M4 12l16-8-6 16-2-6z" />
    <template v-else-if="name === 'grip'">
      <circle cx="9" cy="6" r="1" />
      <circle cx="15" cy="6" r="1" />
      <circle cx="9" cy="12" r="1" />
      <circle cx="15" cy="12" r="1" />
      <circle cx="9" cy="18" r="1" />
      <circle cx="15" cy="18" r="1" />
    </template>
    <template v-else-if="name === 'external'">
      <path d="M14 4h6v6" />
      <path d="M20 4l-9 9" />
      <path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
    </template>
    <rect v-else-if="name === 'stop'" x="6" y="6" width="12" height="12" rx="2" />
    <template v-else-if="name === 'chart'">
      <path d="M4 20h16" />
      <path d="M7 20v-7M12 20V5M17 20v-10" />
    </template>
    <template v-else-if="name === 'server'">
      <rect x="3" y="4" width="18" height="7" rx="2" />
      <rect x="3" y="13" width="18" height="7" rx="2" />
      <path d="M7 7.5h.01M7 16.5h.01" />
    </template>
    <template v-else-if="name === 'users'">
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14a6.5 6.5 0 0 1 3.5 6" />
    </template>
    <template v-else-if="name === 'calendar'">
      <rect x="4" y="5" width="16" height="15" rx="2" />
      <path d="M4 10h16M9 3v4M15 3v4" />
    </template>
    <template v-else-if="name === 'chat'">
      <path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.4A8 8 0 1 1 20 12z" />
      <path d="M9 11h6M9 14h4" />
    </template>
    <path v-else-if="name === 'close'" d="M6 6l12 12M18 6L6 18" />
    <path v-else-if="name === 'trash'" d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
    <template v-else-if="name === 'gear'">
      <circle cx="12" cy="12" r="3" />
      <path
        d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"
      />
    </template>
    <template v-else-if="name === 'panel-collapse'">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16M16 10l-2 2 2 2" />
    </template>
    <template v-else-if="name === 'panel-expand'">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16M14 10l2 2-2 2" />
    </template>
    <path v-else-if="name === 'chevrons'" d="M8 9l4-4 4 4M8 15l4 4 4-4" />
    <template v-else-if="name === 'lock'">
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </template>
    <path v-else-if="name === 'check'" d="M5 12l5 5 9-10" />
    <template v-else-if="name === 'refresh'">
      <path d="M20 11a8 8 0 0 0-14.6-4.5L4 8" />
      <path d="M4 4v4h4" />
      <path d="M4 13a8 8 0 0 0 14.6 4.5L20 16" />
      <path d="M20 20v-4h-4" />
    </template>
    <template v-else-if="name === 'monitor'">
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </template>
    <template v-else-if="name === 'phone'">
      <rect x="7" y="3" width="10" height="18" rx="2" />
      <path d="M11 18h2" />
    </template>
    <path v-else-if="name === 'play'" d="M8 5v14l11-7z" />
    <path v-else-if="name === 'pencil'" d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4" />
    <template v-else-if="name === 'more'">
      <circle cx="5" cy="12" r="1" />
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
    </template>
    <path v-else-if="name === 'pin'" d="M12 17v5M9 3h6l-1 6 3 4H7l3-4z" />
    <template v-else-if="name === 'copy'">
      <rect x="8" y="8" width="12" height="12" rx="2" />
      <path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" />
    </template>
    <path v-else-if="name === 'undo'" d="M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />
    <path v-else-if="name === 'arrow-up'" d="M12 19V5M5 12l7-7 7 7" />
    <path v-else-if="name === 'arrow-right'" d="M5 12h14M13 6l6 6-6 6" />
    <path v-else-if="name === 'arrow-left'" d="M19 12H5M11 6l-6 6 6 6" />
    <path v-else-if="name === 'file'" d="M14 3H6v18h12V7zM14 3v4h4" />
    <path v-else-if="name === 'archive'" d="M3 4h18v4H3zM5 8v12h14V8M10 12h4" />
  </svg>
</template>
