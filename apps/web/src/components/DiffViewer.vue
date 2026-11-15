<script setup lang="ts">
import type { TicketDiff } from '@kanbrigade/shared'
import { computed, nextTick, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import { useIsMobile } from '@/composables/useIsMobile'
import {
  diffTotals,
  parsePatch,
  splitRows,
  type PatchFile,
  type PatchFileStatus,
  type PatchLine,
} from '@/lib/patch'

const props = defineProps<{ diff: TicketDiff }>()

/** Files with more lines than this start collapsed: rendering them all at once is slow. */
const LARGE_FILE_LINES = 1000

/** Chip of the statuses worth a label; the label is `diffViewer.status.<status>`. */
const STATUS_CHIPS: Partial<Record<PatchFileStatus, string>> = {
  added: 'chip-ok',
  deleted: 'chip-danger',
  renamed: 'chip-info',
}
const SIGN: Record<PatchLine['kind'], string> = {
  added: '+',
  removed: '−',
  context: ' ',
  hunk: '',
  note: '',
}

const isMobile = useIsMobile()
const sideBySide = ref(false)
const split = computed(() => sideBySide.value && !isMobile.value)

const files = computed(() => parsePatch(props.diff.patch))
const totals = computed(() => diffTotals(props.diff.files))
/** Files the patch leaves out when the server cut it. */
const missing = computed(() => Math.max(0, props.diff.files.length - files.value.length))

const collapsed = ref(new Set<string>())
watch(
  files,
  (value) => {
    collapsed.value = new Set(
      value.filter((file) => file.binary || isLarge(file)).map((file) => file.path),
    )
  },
  { immediate: true },
)
const allCollapsed = computed(() => files.value.every((file) => collapsed.value.has(file.path)))

function isLarge(file: PatchFile): boolean {
  return file.lines.length > LARGE_FILE_LINES
}

function toggle(file: PatchFile) {
  const next = new Set(collapsed.value)
  if (!next.delete(file.path)) next.add(file.path)
  collapsed.value = next
}

function toggleAll() {
  collapsed.value = allCollapsed.value ? new Set() : new Set(files.value.map((file) => file.path))
}

function anchor(index: number): string {
  return `diff-file-${index}`
}

async function goTo(file: PatchFile, index: number) {
  if (!file.binary && collapsed.value.has(file.path)) toggle(file)
  await nextTick()
  document.getElementById(anchor(index))?.scrollIntoView({ block: 'start', behavior: 'smooth' })
}
</script>

<template>
  <div class="viewer">
    <div class="head">
      <span class="mono range">{{ diff.base }} … {{ diff.branch }}</span>
      <span class="mono counts">
        <span class="add">+{{ totals.additions }}</span>
        <span class="del">−{{ totals.deletions }}</span>
      </span>
      <span class="spacer"></span>
      <template v-if="files.length">
        <div v-if="!isMobile" role="group" :aria-label="$t('diffViewer.display')" class="segmented">
          <button type="button" :aria-pressed="!sideBySide" @click="sideBySide = false">
            {{ $t('diffViewer.unified') }}
          </button>
          <button type="button" :aria-pressed="sideBySide" @click="sideBySide = true">
            {{ $t('diffViewer.sideBySide') }}
          </button>
        </div>
        <button type="button" class="btn btn-sm" @click="toggleAll">
          {{ allCollapsed ? $t('diffViewer.expandAll') : $t('diffViewer.collapseAll') }}
        </button>
      </template>
    </div>

    <p v-if="!files.length && !diff.patch.trim()" class="empty">{{ $t('diffViewer.noChange') }}</p>
    <pre v-else-if="!files.length" class="raw mono">{{ diff.patch }}</pre>
    <template v-else>
      <nav :aria-label="$t('diffViewer.files')" class="toc">
        <ul>
          <li v-for="(file, i) in files" :key="file.path">
            <button type="button" class="mono" @click="goTo(file, i)">{{ file.path }}</button>
            <span v-if="STATUS_CHIPS[file.status]" class="chip" :class="STATUS_CHIPS[file.status]">
              {{ $t(`diffViewer.status.${file.status}`) }}
            </span>
            <span class="mono counts">
              <span class="add">+{{ file.additions }}</span>
              <span class="del">−{{ file.deletions }}</span>
            </span>
          </li>
        </ul>
        <p v-if="missing" class="hint">
          {{ $t('diffViewer.truncated', missing) }}
        </p>
      </nav>

      <section
        v-for="(file, i) in files"
        :id="anchor(i)"
        :key="file.path"
        class="file"
        :aria-label="file.path"
      >
        <header class="file-head">
          <button
            type="button"
            class="toggle"
            :aria-expanded="!collapsed.has(file.path)"
            @click="toggle(file)"
          >
            <AppIcon
              :name="collapsed.has(file.path) ? 'chevron-right' : 'chevron-down'"
              :size="16"
            />
            <span class="mono path">
              <template v-if="file.oldPath">{{ file.oldPath }} → </template>{{ file.path }}
            </span>
          </button>
          <span v-if="STATUS_CHIPS[file.status]" class="chip" :class="STATUS_CHIPS[file.status]">
            {{ $t(`diffViewer.status.${file.status}`) }}
          </span>
          <span class="mono counts">
            <span class="add">+{{ file.additions }}</span>
            <span class="del">−{{ file.deletions }}</span>
          </span>
        </header>

        <p v-if="file.binary" class="notice">{{ $t('diffViewer.binary') }}</p>
        <p v-else-if="collapsed.has(file.path) && isLarge(file)" class="notice">
          {{ $t('diffViewer.large', file.lines.length) }}
          <button type="button" class="btn btn-sm" @click="toggle(file)">
            {{ $t('diffViewer.show') }}
          </button>
        </p>
        <template v-else-if="!collapsed.has(file.path)">
          <p v-if="!file.lines.length" class="notice">{{ $t('diffViewer.noContentChange') }}</p>
          <div v-else-if="split" class="code">
            <table class="mono split">
              <colgroup>
                <col class="num-col" />
                <col />
                <col class="num-col" />
                <col />
              </colgroup>
              <tbody>
                <template v-for="(row, j) in splitRows(file.lines)" :key="j">
                  <tr v-if="row.kind === 'full'" :class="row.line.kind">
                    <td colspan="4" class="text">{{ row.line.text }}</td>
                  </tr>
                  <tr v-else>
                    <td class="num" :class="row.left?.kind ?? 'blank'">{{ row.left?.oldLine }}</td>
                    <td class="text" :class="row.left?.kind ?? 'blank'">
                      <template v-if="row.left">
                        <span class="sign" aria-hidden="true">{{ SIGN[row.left.kind] }}</span>{{
                          row.left.text
                        }}
                      </template>
                    </td>
                    <td class="num" :class="row.right?.kind ?? 'blank'">
                      {{ row.right?.newLine }}
                    </td>
                    <td class="text" :class="row.right?.kind ?? 'blank'">
                      <template v-if="row.right">
                        <span class="sign" aria-hidden="true">{{ SIGN[row.right.kind] }}</span>{{
                          row.right.text
                        }}
                      </template>
                    </td>
                  </tr>
                </template>
              </tbody>
            </table>
          </div>
          <div v-else class="code">
            <table class="mono unified">
              <tbody>
                <tr v-for="(line, j) in file.lines" :key="j" :class="line.kind">
                  <template v-if="line.kind === 'hunk' || line.kind === 'note'">
                    <td class="num"></td>
                    <td class="num"></td>
                    <td class="text">{{ line.text }}</td>
                  </template>
                  <template v-else>
                    <td class="num">{{ line.oldLine }}</td>
                    <td class="num">{{ line.newLine }}</td>
                    <td class="text">
                      <span class="sign" aria-hidden="true">{{ SIGN[line.kind] }}</span>{{
                        line.text
                      }}
                    </td>
                  </template>
                </tr>
              </tbody>
            </table>
          </div>
        </template>
      </section>
    </template>
  </div>
</template>

<style scoped>
.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  padding: 10px 16px;
  font-size: 12px;
  color: var(--subtle);
  border-bottom: 1px solid var(--border-soft);
}
.range {
  overflow-wrap: anywhere;
}
.counts {
  display: inline-flex;
  gap: 8px;
  font-size: 12px;
  white-space: nowrap;
}
.add {
  color: var(--ok-text);
}
.del {
  color: var(--danger);
}
.toc {
  padding: 8px 16px;
  border-bottom: 1px solid var(--border-soft);
}
.toc ul {
  list-style: none;
  margin: 0;
  padding: 0;
}
.toc li {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 2px 0;
}
.toc li button {
  flex: 1;
  padding: 0;
  border: 0;
  background: none;
  color: var(--accent);
  font-size: 12px;
  text-align: left;
  overflow-wrap: anywhere;
  cursor: pointer;
}
.toc li button:hover {
  text-decoration: underline;
}
.toc .chip {
  padding: 0 6px;
  font-size: 11px;
}
.hint {
  margin: 6px 0 0;
  font-size: 12px;
  color: var(--subtle);
}
.file {
  border-bottom: 1px solid var(--border-soft);
  scroll-margin-top: 0;
}
.file:last-child {
  border-bottom: 0;
}
.file-head {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 16px 6px 8px;
  background: var(--surface-subtle);
  border-bottom: 1px solid var(--border-soft);
}
.toggle {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 2px 4px;
  border: 0;
  border-radius: 6px;
  background: none;
  color: var(--text);
  text-align: left;
  cursor: pointer;
}
.path {
  font-size: 12px;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.notice {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 0;
  padding: 12px 16px;
  font-size: 13px;
  color: var(--subtle);
}
.raw {
  margin: 0;
  padding: 16px;
  font-size: 12px;
  overflow-x: auto;
}
.code {
  overflow-x: auto;
}
table {
  border-collapse: collapse;
  font-size: 12px;
  line-height: 1.5;
}
.unified {
  min-width: 100%;
}
.split {
  width: 100%;
  table-layout: fixed;
}
.num-col {
  width: 48px;
}
td {
  padding: 0 8px;
  vertical-align: top;
}
.num {
  min-width: 40px;
  color: var(--subtle);
  text-align: right;
  user-select: none;
  white-space: nowrap;
}
.unified .num {
  width: 1%;
}
.text {
  white-space: pre;
}
.split .text {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.sign {
  display: inline-block;
  width: 1.5ch;
  user-select: none;
}
tr.added td,
td.added {
  background: var(--ok-soft);
}
tr.removed td,
td.removed {
  background: var(--danger-soft);
}
tr.added .num,
td.num.added {
  color: var(--ok-text);
}
tr.removed .num,
td.num.removed {
  color: var(--danger);
}
tr.hunk td {
  padding-block: 4px;
  background: var(--accent-soft);
  color: var(--accent-strong);
}
tr.note td {
  color: var(--subtle);
  font-style: italic;
}
td.blank {
  background: var(--surface-muted);
}
</style>
