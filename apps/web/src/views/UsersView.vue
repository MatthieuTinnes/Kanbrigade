<script setup lang="ts">
import type { UserSummary } from '@kanbrigade/shared'
import { onMounted, ref, useTemplateRef } from 'vue'
import { api } from '@/api/client'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import { timeAgo } from '@/lib/format'
import { useAuthStore } from '@/stores/auth'

const auth = useAuthStore()
const users = ref<UserSummary[]>()
const error = ref<string>()
const busy = ref<string>()
const toDelete = ref<UserSummary>()
const confirm = useTemplateRef<InstanceType<typeof ConfirmDialog>>('confirm')

async function load() {
  try {
    users.value = await api.listUsers()
  } catch (e) {
    error.value = (e as Error).message
  }
}

async function toggle(user: UserSummary) {
  busy.value = user.id
  error.value = undefined
  try {
    const updated = await api.updateUser(user.id, { disabled: !user.disabled })
    users.value = users.value?.map((u) => (u.id === updated.id ? updated : u))
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = undefined
  }
}

function askDelete(user: UserSummary) {
  toDelete.value = user
  confirm.value?.open()
}

async function remove() {
  await api.deleteUser(toDelete.value!.id)
  await load()
}

onMounted(load)
</script>

<template>
  <div>
    <header class="page-header">
      <nav :aria-label="$t('common.breadcrumb')" class="breadcrumb">
        <span class="scope">{{ $t('sidebar.app') }}</span>
      </nav>
      <div class="row">
        <h1>{{ $t('users.title') }}</h1>
      </div>
    </header>

    <div class="body">
      <p class="hint">{{ $t('users.hint') }}</p>
      <p v-if="error" class="error-text" role="alert">{{ error }}</p>
      <p v-if="!users && !error" class="hint">{{ $t('common.loading') }}</p>
      <section v-if="users" class="card table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">{{ $t('users.columns.user') }}</th>
              <th scope="col">{{ $t('users.columns.role') }}</th>
              <th scope="col">{{ $t('users.columns.projects') }}</th>
              <th scope="col">{{ $t('users.columns.lastSeen') }}</th>
              <th scope="col">
                <span class="visually-hidden">{{ $t('users.columns.actions') }}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="user in users" :key="user.id" :class="{ off: user.disabled }">
              <td>
                <span class="name">{{ user.name }}</span>
                <span class="mono sub"
                  >{{ user.login }}{{ user.email ? ` · ${user.email}` : '' }}</span
                >
              </td>
              <td class="nowrap">
                <span class="chip" :class="user.role === 'admin' ? 'chip-info' : 'chip-outline'">{{
                  $t(`settings.roles.${user.role}`)
                }}</span>
                <span v-if="user.disabled" class="chip chip-danger">{{
                  $t('users.disabled')
                }}</span>
              </td>
              <td>{{ user.projectCount }}</td>
              <td
                class="nowrap"
                :title="
                  user.lastLoginAt
                    ? $t('users.lastLoginTitle', {
                        date: new Date(user.lastLoginAt).toLocaleString(),
                      })
                    : undefined
                "
              >
                {{ user.lastSeenAt ? timeAgo(user.lastSeenAt) : $t('users.never') }}
              </td>
              <td>
                <div class="actions">
                  <span v-if="user.id === auth.user?.id" class="hint">{{ $t('users.you') }}</span>
                  <template v-else>
                    <button
                      type="button"
                      class="btn btn-sm"
                      :disabled="busy === user.id"
                      @click="toggle(user)"
                    >
                      {{ user.disabled ? $t('users.enable') : $t('users.disable') }}
                    </button>
                    <button
                      v-if="user.id !== 'default'"
                      type="button"
                      class="btn btn-sm btn-ghost btn-danger"
                      @click="askDelete(user)"
                    >
                      {{ $t('users.delete') }}
                    </button>
                  </template>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </section>
    </div>

    <ConfirmDialog
      ref="confirm"
      :title="$t('users.deleteTitle', { name: toDelete?.name ?? '' })"
      :confirm-label="$t('users.delete')"
      :action="remove"
    >
      <p>{{ $t('users.deleteBody', { n: toDelete?.projectCount ?? 0 }) }}</p>
    </ConfirmDialog>
  </div>
</template>

<style scoped>
.body {
  padding: 20px 32px 40px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.hint {
  margin: 0;
  font-size: 13px;
  color: var(--subtle);
}
.table-wrap {
  overflow-x: auto;
}
table {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
}
th {
  text-align: left;
  font-size: 12px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--muted);
  padding: 10px 16px;
  border-bottom: 1px solid var(--border);
  background: var(--surface-muted);
  white-space: nowrap;
}
td {
  padding: 10px 16px;
  border-bottom: 1px solid var(--border-soft);
  vertical-align: middle;
}
tr:last-child td {
  border-bottom: 0;
}
tr.off .name {
  color: var(--subtle);
}
.name {
  display: block;
  font-weight: 500;
}
.sub {
  font-size: 12px;
  color: var(--subtle);
}
.nowrap {
  white-space: nowrap;
}
.chip + .chip {
  margin-left: 6px;
}
/* The flex container sits inside the cell: a flex <td> drops out of the table layout. */
.actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  white-space: nowrap;
}
@media (max-width: 720px) {
  .body {
    padding: 16px;
  }
}
</style>
