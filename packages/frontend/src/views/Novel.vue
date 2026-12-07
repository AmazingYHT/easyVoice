<template>
  <div class="novel-page">
    <div class="page-head">
      <div>
        <h1>小说书架</h1>
        <p>扫描服务器上的小说目录，或用浏览器导入 txt / epub / pdf / mobi / docx / doc / chm / zip / rar；点开书籍即可阅读并转成有声</p>
      </div>
      <div class="head-actions">
        <el-button type="primary" @click="openScanDialog">扫描本地书籍</el-button>
        <el-upload
          ref="uploadRef"
          :auto-upload="false"
          :show-file-list="false"
          accept=".txt,.epub,.pdf,.mobi,.docx,.doc,.chm,.zip,.rar"
          :on-change="handleFile"
        >
          <el-button>上传 txt / epub / pdf / mobi / Word / CHM / 压缩包</el-button>
        </el-upload>
        <el-button @click="openPaste">粘贴文本</el-button>
      </div>
    </div>

    <div class="toolbar">
      <el-input v-model="keyword" class="search" placeholder="搜索书名、作者或文件夹" clearable />
      <el-select v-model="sortBy" class="sort-select" placeholder="默认顺序" aria-label="排序方式">
        <el-option v-for="item in SHELF_SORTS" :key="item.value" :value="item.value" :label="item.label" />
      </el-select>
      <span class="hint">{{ countHint }}</span>
      <span class="spacer" />
      <el-radio-group v-model="viewMode" size="small" class="view-toggle" aria-label="切换书架视图">
        <el-radio-button value="grid" title="平铺视图">
          <el-icon><Grid /></el-icon>
        </el-radio-button>
        <el-radio-button value="list" title="详细信息">
          <el-icon><List /></el-icon>
        </el-radio-button>
      </el-radio-group>
      <el-button text type="danger" :disabled="!totalAll" :loading="clearing" @click="clearAllBooks">
        清空书架
      </el-button>
      <el-button text :loading="booksLoading" @click="loadBooks">刷新</el-button>
    </div>

    <div v-if="isScanning" class="scan-banner">
      <div class="scan-banner-main">
        <span class="scan-banner-text">{{ scanPhaseText }}</span>
        <el-progress
          v-if="scanState?.phase === 'analyzing'"
          class="scan-banner-bar"
          :percentage="scanPercent"
          :stroke-width="8"
          :show-text="false"
        />
      </div>
      <span class="scan-banner-count">
        新增 {{ scanState?.added || 0 }} · 更新 {{ scanState?.updated || 0 }} · 跳过 {{ scanState?.skipped || 0 }}
      </span>
      <el-button text type="primary" @click="openScanDialog">查看</el-button>
      <el-button text type="danger" :loading="scanState?.cancelling" @click="stopScan">停止</el-button>
    </div>

    <nav v-if="!searchActive && (shelfKey || folderPath.length)" class="crumbs">
      <a class="crumb" @click="goRoot">全部书架</a>
      <template v-if="shelfKey">
        <span class="crumb-sep">/</span>
        <a v-if="folderPath.length" class="crumb" @click="goTo([])">{{ currentShelfName }}</a>
        <span v-else class="crumb current">{{ currentShelfName }}</span>
        <template v-for="(segment, index) in folderPath" :key="index">
          <span class="crumb-sep">/</span>
          <a v-if="index < folderPath.length - 1" class="crumb" @click="goTo(folderPath.slice(0, index + 1))">
            {{ segment }}
          </a>
          <span v-else class="crumb current">{{ segment }}</span>
        </template>
      </template>
    </nav>

    <div v-loading="booksLoading || clearing" :class="viewMode === 'grid' ? 'shelf-grid' : 'shelf-list'">
      <div v-if="viewEmpty" class="empty">
        <p>{{ emptyText }}</p>
        <el-button v-if="!totalAll" type="primary" plain @click="openScanDialog">扫描本地书籍</el-button>
        <el-button v-else-if="shelfKey" text @click="goRoot">返回全部书架</el-button>
      </div>

      <template v-if="viewMode === 'grid'">
        <div
          v-for="shelf in rootShelves"
          :key="`shelf:${shelf.key}`"
          class="book-card folder-card shelf-card"
          @click="enterShelf(shelf)"
        >
          <div class="folder-face">
            <el-icon :size="46"><UploadFilled v-if="shelf.kind === 'upload'" /><Collection v-else /></el-icon>
            <span v-if="shelf.isDefault" class="archive-tag">默认</span>
            <el-button
              v-if="shelf.kind === 'library'"
              class="shelf-scan-btn"
              text
              circle
              size="small"
              title="只扫描此书架"
              :disabled="isScanning"
              @click.stop="runScan(shelf.path)"
            >
              <el-icon><Refresh /></el-icon>
            </el-button>
          </div>
          <div class="book-info">
            <div class="book-name" :title="shelf.path || shelf.name">{{ shelf.name }}</div>
            <div class="book-sub">{{ shelf.count }} 本</div>
            <div class="book-meta shelf-path" :title="shelf.path || ''">
              {{ shelf.kind === 'upload' ? '浏览器上传与粘贴导入' : shelf.path }}
            </div>
          </div>
        </div>

        <template
          v-for="entry in pageEntries"
          :key="entry.kind === 'folder' ? `folder:${entry.folder.name}` : `book:${entry.book.id}`"
        >
          <div
            v-if="entry.kind === 'folder'"
            class="book-card folder-card"
            :class="{ 'archive-card': isArchiveFolder(entry.folder.name) }"
            @click="enterFolder(entry.folder.name)"
          >
            <div class="folder-face">
              <el-icon :size="46"><Box v-if="isArchiveFolder(entry.folder.name)" /><Folder v-else /></el-icon>
              <span v-if="isArchiveFolder(entry.folder.name)" class="archive-tag">
                {{ entry.folder.name.split('.').pop()?.toUpperCase() }}
              </span>
            </div>
            <div class="book-info">
              <div class="book-name" :title="entry.folder.name">{{ entry.folder.name }}</div>
              <div class="book-sub">{{ folderSubtitle(entry.folder) }}</div>
            </div>
          </div>

          <div v-else class="book-card" @click="openBook(entry.book)">
            <div class="cover-wrap">
              <NovelCover :seed="entry.book.id" :title="entry.book.title" :author="entry.book.author" />
              <span class="source-tag">
                {{ searchActive && entry.book.shelfName ? entry.book.shelfName : entry.book.source === 'scan' ? '本地' : '导入' }}
              </span>
              <el-dropdown trigger="click" class="book-menu" @command="(cmd: string) => handleCommand(cmd, entry.book)">
                <el-button class="menu-btn" text size="small" @click.stop>⋯</el-button>
                <template #dropdown>
                  <el-dropdown-menu>
                    <el-dropdown-item command="open">打开</el-dropdown-item>
                    <el-dropdown-item command="remove" divided>从书架移除</el-dropdown-item>
                  </el-dropdown-menu>
                </template>
              </el-dropdown>
            </div>
            <div class="book-info">
              <div class="book-name" :title="entry.book.title">{{ entry.book.title }}</div>
              <div class="book-sub">{{ entry.book.author || '未知作者' }}</div>
              <div class="book-meta">
                {{ entry.book.chapterCount }} 章 · {{ formatChars(entry.book.charCount) }}
                <span class="book-format">{{ formatLabel(entry.book) }}</span>
              </div>
            </div>
          </div>
        </template>
      </template>

      <template v-else>
        <div class="list-head">
          <span>名称</span>
          <span>作者</span>
          <span>格式</span>
          <span>章节</span>
          <span>字数</span>
          <span>大小</span>
          <span>修改时间</span>
          <span />
        </div>

        <div
          v-for="shelf in rootShelves"
          :key="`list-shelf:${shelf.key}`"
          class="list-row folder-row shelf-row"
          @click="enterShelf(shelf)"
        >
          <span class="col-name">
            <el-icon class="row-icon shelf">
              <UploadFilled v-if="shelf.kind === 'upload'" /><Collection v-else />
            </el-icon>
            <span class="row-title" :title="shelf.path || shelf.name">{{ shelf.name }}</span>
            <el-tag v-if="shelf.isDefault" size="small" class="row-tag">默认</el-tag>
          </span>
          <span class="col-author shelf-path" :title="shelf.path || ''">
            {{ shelf.kind === 'upload' ? '浏览器导入' : shelf.path }}
          </span>
          <span>书架</span>
          <span>{{ shelf.count }} 本</span>
          <span class="muted">—</span>
          <span class="muted">—</span>
          <span class="muted">—</span>
          <span class="row-scan">
            <el-button
              v-if="shelf.kind === 'library'"
              text
              size="small"
              title="只扫描此书架"
              :disabled="isScanning"
              @click.stop="runScan(shelf.path)"
            >
              <el-icon><Refresh /></el-icon>
            </el-button>
          </span>
        </div>

        <template
          v-for="entry in pageEntries"
          :key="entry.kind === 'folder' ? `list-folder:${entry.folder.name}` : `list-book:${entry.book.id}`"
        >
          <div
            v-if="entry.kind === 'folder'"
            class="list-row folder-row"
            :class="{ 'archive-row': isArchiveFolder(entry.folder.name) }"
            @click="enterFolder(entry.folder.name)"
          >
            <span class="col-name">
              <el-icon class="row-icon"><Box v-if="isArchiveFolder(entry.folder.name)" /><Folder v-else /></el-icon>
              <span class="row-title" :title="entry.folder.name">{{ entry.folder.name }}</span>
            </span>
            <span class="muted">{{ entry.folder.count }} 本</span>
            <span>{{ isArchiveFolder(entry.folder.name) ? entry.folder.name.split('.').pop()?.toUpperCase() : '文件夹' }}</span>
            <span>{{ entry.folder.chapterCount }} 章</span>
            <span>{{ formatChars(entry.folder.charCount) }}</span>
            <span>{{ formatBytes(entry.folder.fileSize) }}</span>
            <span class="col-time">{{ formatTime(entry.folder.updatedAt) }}</span>
            <span />
          </div>

          <div v-else class="list-row" @click="openBook(entry.book)">
            <span class="col-name">
              <el-icon class="row-icon book"><Document /></el-icon>
              <span class="row-title" :title="entry.book.title">{{ entry.book.title }}</span>
              <el-tag v-if="searchActive && entry.book.shelfName" size="small" class="row-tag shelf-tag">{{ entry.book.shelfName }}</el-tag>
              <el-tag v-else-if="entry.book.source !== 'scan'" size="small" class="row-tag">导入</el-tag>
            </span>
            <span class="col-author" :title="entry.book.author || ''">{{ entry.book.author || '—' }}</span>
            <span><span class="book-format">{{ formatLabel(entry.book) }}</span></span>
            <span>{{ entry.book.chapterCount }} 章</span>
            <span>{{ formatChars(entry.book.charCount) }}</span>
            <span>{{ formatBytes(entry.book.fileSize) }}</span>
            <span class="col-time">{{ formatTime(entry.book.updatedAt) }}</span>
            <span class="col-actions" @click.stop>
              <el-dropdown trigger="click" @command="(cmd: string) => handleCommand(cmd, entry.book)">
                <el-button text size="small" class="row-menu">⋯</el-button>
                <template #dropdown>
                  <el-dropdown-menu>
                    <el-dropdown-item command="open">打开</el-dropdown-item>
                    <el-dropdown-item command="remove" divided>从书架移除</el-dropdown-item>
                  </el-dropdown-menu>
                </template>
              </el-dropdown>
            </span>
          </div>
        </template>
      </template>
    </div>

    <div v-if="totalBooks" class="pager">
      <el-pagination
        v-model:current-page="currentPage"
        v-model:page-size="pageSize"
        :total="totalBooks"
        :page-sizes="[48, 96, 192]"
        layout="total, sizes, prev, pager, next"
        background
      />
    </div>

    <el-dialog v-model="scanDialog" title="本地书库" width="660px">
      <el-alert
        type="info"
        :closable="false"
        show-icon
        title="扫描服务器本机目录里的 .txt / .epub / .pdf / .mobi / .docx / .doc / .chm 小说和 .zip / .rar 压缩包（含子目录，压缩包内的每个小说文件单独入库）。大库首次扫描在后台进行，可以关闭窗口或刷新页面，进度会继续显示。Docker 部署需先把宿主机目录挂载进容器，再填写容器内路径。"
      />

      <div v-if="isScanning" class="scan-progress">
        <div class="scan-progress-head">
          <span>{{ scanPhaseText }}</span>
          <span v-if="scanState?.phase === 'analyzing'">{{ scanPercent }}%</span>
        </div>
        <el-progress
          v-if="scanState?.phase === 'analyzing'"
          :percentage="scanPercent"
          :stroke-width="10"
          :show-text="false"
        />
        <div v-if="scanState?.current" class="scan-current" :title="scanState.current">
          正在解析：{{ scanState.current }}
        </div>
        <div class="scan-counts">
          新增 {{ scanState?.added || 0 }} · 更新 {{ scanState?.updated || 0 }} · 下架
          {{ scanState?.removed || 0 }} · 跳过 {{ scanState?.skipped || 0 }}
        </div>
        <el-alert
          v-if="scanState?.truncated"
          type="warning"
          :closable="false"
          show-icon
          :title="`文件数达到单次扫描上限（${scanState?.fileLimit || 200000}），其余文件未处理`"
        />
      </div>

      <el-collapse v-if="!isScanning && scanSkippedItems.length" class="scan-skipped">
        <el-collapse-item
          :title="`上次扫描跳过的文件（显示 ${scanSkippedItems.length} 条 / 共 ${scanState?.skipped || 0} 条）`"
        >
          <div v-for="item in scanSkippedItems" :key="item.path" class="skipped-item">
            <div class="skipped-path" :title="item.path">{{ item.path }}</div>
            <div class="skipped-reason">{{ item.reason }}</div>
          </div>
        </el-collapse-item>
      </el-collapse>

      <div class="library-dir">
        <span>默认书库：</span>
        <code>{{ library.defaultDir }}</code>
      </div>

      <div class="source-list">
        <div v-for="source in library.sources" :key="source.path" class="source-item">
          <div class="source-main">
            <div class="source-path">{{ source.path }}</div>
            <div class="source-meta">
              <el-tag v-if="source.isDefault" size="small" type="info">默认</el-tag>
              <el-tag v-if="!source.exists" size="small" type="danger">目录不存在</el-tag>
              <span v-else>{{ source.bookCount }} 本</span>
            </div>
          </div>
          <div class="source-actions">
            <el-button text type="primary" size="small" :disabled="isScanning" @click="runScan(source.path)">
              扫描
            </el-button>
            <el-button
              v-if="!source.isDefault"
              text
              type="danger"
              size="small"
              :disabled="isScanning"
              @click="removeSource(source)"
            >
              移除
            </el-button>
          </div>
        </div>
      </div>

      <div class="source-add">
        <el-input v-model="newSource" placeholder="服务器本机绝对路径，如 D:/小说 或 /books" @keyup.enter="addSource" />
        <el-button :loading="addingSource" @click="addSource">添加</el-button>
      </div>

      <template #footer>
        <div class="scan-foot">
          <el-button text size="small" :disabled="!library.excludedCount" @click="openRestoreDialog">
            恢复已移除书籍{{ library.excludedCount ? `（${library.excludedCount}）` : '' }}
          </el-button>
          <span class="spacer" />
          <el-button @click="scanDialog = false">关闭</el-button>
          <el-button v-if="isScanning" type="danger" plain :loading="scanState?.cancelling" @click="stopScan">
            停止扫描
          </el-button>
          <el-button v-else type="primary" @click="runScan()">开始扫描</el-button>
        </div>
      </template>
    </el-dialog>

    <el-dialog v-model="restoreDialog" title="恢复已移除书籍" width="640px" append-to-body>
      <p class="restore-tip">勾选后恢复到书架，恢复时会重新扫描；源 txt 已不存在的无法恢复。</p>
      <el-input
        v-model="restoreKeyword"
        class="restore-search"
        placeholder="搜索书名或作者"
        clearable
      />
      <div v-loading="excludedLoading" class="restore-list">
        <el-checkbox-group v-model="restoreSelected">
          <el-checkbox v-for="book in pagedExcludedBooks" :key="book.path" :value="book.path" class="restore-item">
            <span class="restore-main">
              <span class="restore-title">{{ book.title }}</span>
              <span class="restore-sub">
                {{ book.author || '未知作者' }}
                <el-tag v-if="!book.exists" size="small" type="danger">文件不存在</el-tag>
              </span>
              <span class="restore-path">{{ displayExcludedPath(book.path) }}</span>
            </span>
          </el-checkbox>
        </el-checkbox-group>
        <div v-if="!excludedLoading && !excludedBooks.length" class="restore-empty">没有被移除的书籍</div>
        <div v-else-if="!excludedLoading && !filteredExcludedBooks.length" class="restore-empty">
          没有匹配的书籍
        </div>
      </div>
      <el-pagination
        v-if="filteredExcludedBooks.length"
        v-model:current-page="restorePage"
        class="restore-pager"
        :page-size="RESTORE_PAGE_SIZE"
        :total="filteredExcludedBooks.length"
        layout="prev, pager, next"
        background
      />
      <template #footer>
        <div class="scan-foot">
          <el-button text size="small" :disabled="!filteredExcludedBooks.length" @click="toggleAllRestore">
            {{ allRestoreSelected ? '取消全选' : '全选' }}
          </el-button>
          <el-button text size="small" :disabled="!filteredExcludedBooks.length" @click="invertRestore">
            反选
          </el-button>
          <span class="restore-count">
            已选 {{ restoreSelected.length }} / {{ excludedBooks.length }}
          </span>
          <span class="spacer" />
          <el-button :loading="restoring" :disabled="!excludedBooks.length" @click="restoreAll">一键恢复</el-button>
          <el-button @click="restoreDialog = false">关闭</el-button>
          <el-button type="primary" :loading="restoring" :disabled="!restoreSelected.length" @click="submitRestore">
            恢复所选
          </el-button>
        </div>
      </template>
    </el-dialog>

    <el-dialog v-model="pasteDialog" title="粘贴文本" width="640px">
      <el-form label-position="top">
        <el-form-item label="标题">
          <el-input v-model="pasteTitle" placeholder="可留空自动生成" />
        </el-form-item>
        <el-form-item label="正文">
          <el-input v-model="pasteText" type="textarea" :rows="14" placeholder="粘贴小说全文…" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="pasteDialog = false">取消</el-button>
        <el-button type="primary" :loading="pasteLoading" @click="submitPaste">导入</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Box, Collection, Document, Folder, Grid, List, Refresh, UploadFilled } from '@element-plus/icons-vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { UploadFile, UploadInstance } from 'element-plus'
import NovelCover from '@/components/NovelCover.vue'
import {
  addLibrarySource,
  cancelLibraryScan,
  clearBooks,
  createBook,
  createBookFromFile,
  deleteBook,
  getLibrary,
  getLibraryScan,
  listExcludedBooks,
  listShelfPage,
  removeLibrarySource,
  restoreExcludedBooks,
  startLibraryScan,
  type BookFormat,
  type BookSummary,
  type ExcludedBook,
  type LibraryInfo,
  type LibrarySource,
  type ScanTaskState,
  type ShelfEntry,
  type ShelfFolder,
  type ShelfSort,
  type ShelfSource,
} from '@/api/novel'

const router = useRouter()
const route = useRoute()
const DEFAULT_PAGE_SIZE = 96
const SHELF_PAGE_SIZES = [48, 96, 192]

// 书架状态同步到地址栏，进阅读页再返回时能回到原来的书架、页码、目录和搜索词
function readShelfQuery() {
  const rawSize = Number(route.query.size)
  const rawPage = Number(route.query.page)
  const shelf = typeof route.query.shelf === 'string' ? route.query.shelf : ''
  return {
    size: SHELF_PAGE_SIZES.includes(rawSize) ? rawSize : DEFAULT_PAGE_SIZE,
    page: Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1,
    shelf,
    // 旧链接只有 folder 没有 shelf，已无法定位到具体书库，回到书架首页
    folder: shelf && typeof route.query.folder === 'string' ? route.query.folder.split('/').filter(Boolean) : [],
    keyword: typeof route.query.q === 'string' ? route.query.q : '',
  }
}
const shelfQueryInit = readShelfQuery()

const uploadRef = ref<UploadInstance>()
const pageEntries = ref<ShelfEntry[]>([])
const shelves = ref<ShelfSource[]>([])
const shelfKey = ref(shelfQueryInit.shelf)
const totalBooks = ref(0)
const scopeBooks = ref(0)
const totalAll = ref(0)
const booksLoading = ref(false)
const clearing = ref(false)
const keyword = ref(shelfQueryInit.keyword)
const pageSize = ref(shelfQueryInit.size)
const currentPage = ref(shelfQueryInit.page)

const SHELF_VIEW_KEY = 'easyvoice.novel.shelf-view'
function readShelfView(): string {
  try {
    return localStorage.getItem(SHELF_VIEW_KEY) === 'list' ? 'list' : 'grid'
  } catch {
    return 'grid'
  }
}
const viewMode = ref<string>(readShelfView())
watch(viewMode, (mode) => {
  try {
    localStorage.setItem(SHELF_VIEW_KEY, mode)
  } catch {
    // 隐私模式等场景下忽略写入失败，只影响记忆功能
  }
})

const SHELF_SORT_KEY = 'easyvoice.novel.shelf-sort'
const SHELF_SORTS: { value: ShelfSort | ''; label: string }[] = [
  { value: '', label: '默认顺序' },
  { value: 'title', label: '书名' },
  { value: 'author', label: '作者' },
  { value: 'chars', label: '字数' },
  { value: 'chapters', label: '章节数' },
  { value: 'size', label: '文件大小' },
  { value: 'added', label: '添加时间' },
  { value: 'updated', label: '最近修改' },
]
function readShelfSort(): ShelfSort | '' {
  try {
    const raw = localStorage.getItem(SHELF_SORT_KEY) ?? ''
    return SHELF_SORTS.some((item) => item.value === raw) ? (raw as ShelfSort | '') : ''
  } catch {
    return ''
  }
}
const sortBy = ref<ShelfSort | ''>(readShelfSort())
watch(sortBy, (value) => {
  try {
    localStorage.setItem(SHELF_SORT_KEY, value)
  } catch {
    // 隐私模式等场景下忽略写入失败，只影响记忆功能
  }
})

const scanDialog = ref(false)
const scanState = ref<ScanTaskState | null>(null)
let scanTimer: ReturnType<typeof setInterval> | undefined
const isScanning = computed(() => scanState.value?.status === 'running')
const scanSkippedItems = computed(() => scanState.value?.skippedItems ?? [])
const scanPercent = computed(() => {
  const state = scanState.value
  if (!state || state.phase !== 'analyzing' || !state.total) return 0
  return Math.min(100, Math.floor((state.processed / state.total) * 100))
})
const scanPhaseText = computed(() => {
  const state = scanState.value
  if (!state || state.status !== 'running') return ''
  if (state.cancelling) return '正在停止（当前文件完成后结束）…'
  if (state.phase === 'walking') return `正在遍历目录，已发现 ${state.processed} 个文件`
  return `正在解析 ${state.processed} / ${state.total} 本`
})
const addingSource = ref(false)
const newSource = ref('')
const library = ref<LibraryInfo>({ defaultDir: '', sources: [], excludedCount: 0 })

const restoreDialog = ref(false)
const excludedLoading = ref(false)
const excludedBooks = ref<ExcludedBook[]>([])
const restoreSelected = ref<string[]>([])
const restoreKeyword = ref('')
const restorePage = ref(1)
const RESTORE_PAGE_SIZE = 20
const restoring = ref(false)

const filteredExcludedBooks = computed(() => {
  const key = restoreKeyword.value.trim().toLowerCase()
  if (!key) return excludedBooks.value
  return excludedBooks.value.filter(
    (book) =>
      book.title.toLowerCase().includes(key) ||
      (book.author || '').toLowerCase().includes(key)
  )
})

const pagedExcludedBooks = computed(() => {
  const start = (restorePage.value - 1) * RESTORE_PAGE_SIZE
  return filteredExcludedBooks.value.slice(start, start + RESTORE_PAGE_SIZE)
})

const pasteDialog = ref(false)
const pasteTitle = ref('')
const pasteText = ref('')
const pasteLoading = ref(false)

const folderPath = ref<string[]>(shelfQueryInit.folder)
const searchActive = computed(() => keyword.value.trim().length > 0)
const isArchiveFolder = (name: string) => /\.(zip|rar)$/i.test(name)

let loadTimer: ReturnType<typeof setTimeout> | undefined
function scheduleLoad(delay = 200) {
  clearTimeout(loadTimer)
  loadTimer = setTimeout(() => void loadBooks(), delay)
}

watch([keyword, shelfKey, folderPath, pageSize, sortBy], () => {
  if (currentPage.value !== 1) currentPage.value = 1
  else scheduleLoad()
})

watch(currentPage, () => scheduleLoad())

function currentShelfQuery(): Record<string, string> {
  const query: Record<string, string> = {}
  if (shelfKey.value) query.shelf = shelfKey.value
  if (folderPath.value.length) query.folder = folderPath.value.join('/')
  const q = keyword.value.trim()
  if (q) query.q = q
  if (currentPage.value > 1) query.page = String(currentPage.value)
  if (pageSize.value !== DEFAULT_PAGE_SIZE) query.size = String(pageSize.value)
  return query
}

// 用 replace 同步地址栏，不往历史记录里堆翻页中间态
watch([keyword, shelfKey, folderPath, pageSize, currentPage], () => {
  const target = router.resolve({ path: '/novel', query: currentShelfQuery() })
  if (target.fullPath !== route.fullPath) void router.replace(target)
})

watch(
  () => totalBooks.value,
  (total) => {
    const pages = Math.max(1, Math.ceil(total / pageSize.value))
    if (currentPage.value > pages) currentPage.value = pages
  }
)

watch([restoreKeyword, () => excludedBooks.value.length], () => {
  restorePage.value = 1
})

watch(
  () => filteredExcludedBooks.value.length,
  (total) => {
    const pages = Math.max(1, Math.ceil(total / RESTORE_PAGE_SIZE))
    if (restorePage.value > pages) restorePage.value = pages
  }
)

const currentShelf = computed(() => shelves.value.find((shelf) => shelf.key === shelfKey.value) || null)
const currentShelfName = computed(() => currentShelf.value?.name || '书架')
/** 书架首页只展示书架卡片；搜索时按书籍结果平铺 */
const rootShelves = computed(() => (!shelfKey.value && !searchActive.value ? shelves.value : []))

const countHint = computed(() => {
  if (searchActive.value) return `找到 ${totalBooks.value} 本`
  if (shelfKey.value) return `共 ${scopeBooks.value} 本`
  return `${totalBooks.value} 个书架 · 共 ${totalAll.value} 本`
})

const emptyText = computed(() => {
  if (searchActive.value) return '没有匹配的书籍'
  if (shelfKey.value) return currentShelf.value?.kind === 'upload' ? '还没有导入的书' : '该书架下没有书籍'
  return '书架还是空的'
})

const viewEmpty = computed(() => {
  if (searchActive.value) return !pageEntries.value.length
  if (!shelfKey.value) return !shelves.value.length
  return !pageEntries.value.length
})

function enterShelf(shelf: ShelfSource) {
  shelfKey.value = shelf.key
  folderPath.value = []
}

function goRoot() {
  shelfKey.value = ''
  folderPath.value = []
}

function enterFolder(name: string) {
  folderPath.value = [...folderPath.value, name]
}

function goTo(path: string[]) {
  folderPath.value = path
}

const formatChars = (chars: number) => (chars >= 10000 ? `${(chars / 10000).toFixed(1)} 万字` : `${chars} 字`)
const formatBytes = (size: number) => {
  if (!size || size < 0) return '—'
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(0)} KB`
  if (size < 1024 * 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`
  return `${(size / 1024 / 1024 / 1024).toFixed(2)} GB`
}
const formatTime = (value: string) => {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  const pad = (part: number) => String(part).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}
/** Archive members show container + inner format, e.g. "ZIP · TXT". */
const formatLabel = (book: { format?: BookFormat; archivePath?: string }) => {
  const inner = (book.format || 'txt').toUpperCase()
  if (!book.archivePath) return inner
  return `${/\.rar$/i.test(book.archivePath) ? 'RAR' : 'ZIP'} · ${inner}`
}
/** Folder cards surface the aggregated metric that drives the current sort. */
function folderSubtitle(folder: ShelfFolder): string {
  const base = `${folder.count} 本`
  if (sortBy.value === 'chars') return `${base} · ${formatChars(folder.charCount)}`
  if (sortBy.value === 'chapters') return `${base} · ${folder.chapterCount} 章`
  if (sortBy.value === 'size') return `${base} · ${formatBytes(folder.fileSize)}`
  if (sortBy.value === 'added') return `${base} · ${formatTime(folder.addedAt)}`
  if (sortBy.value === 'updated') return `${base} · ${formatTime(folder.updatedAt)}`
  return base
}
const displayExcludedPath = (value: string) => value.replace(/\u0001/g, ' › ')

let loadToken = 0

async function loadBooks() {
  const token = ++loadToken
  booksLoading.value = true
  try {
    const page = await listShelfPage({
      shelf: shelfKey.value || undefined,
      folder: folderPath.value.join('/'),
      q: keyword.value.trim() || undefined,
      sort: sortBy.value || undefined,
      offset: (currentPage.value - 1) * pageSize.value,
      limit: pageSize.value,
    })
    if (token !== loadToken) return
    pageEntries.value = page.entries
    shelves.value = page.shelves
    totalBooks.value = page.total
    scopeBooks.value = page.scopeBooks
    totalAll.value = page.totalAll
    // 书架目录已不存在（例如在「本地书库」里移除了该目录）时回到书架首页
    if (!searchActive.value && shelfKey.value && !page.shelves.some((shelf) => shelf.key === shelfKey.value)) {
      shelfKey.value = ''
      folderPath.value = []
      currentPage.value = 1
    }
  } catch (err) {
    if (token === loadToken) ElMessage.error((err as Error).message)
  } finally {
    if (token === loadToken) booksLoading.value = false
  }
}

async function loadLibrary() {
  try {
    library.value = await getLibrary()
  } catch (err) {
    ElMessage.error((err as Error).message)
  }
}

function openBook(book: BookSummary) {
  // 带上书架状态，阅读页「返回书架」才能回到同一页
  router.push({ path: `/novel/${book.id}`, query: currentShelfQuery() })
}

async function openScanDialog() {
  scanDialog.value = true
  await Promise.all([loadLibrary(), syncScanState()])
}

function stopScanPolling() {
  if (scanTimer) {
    clearInterval(scanTimer)
    scanTimer = undefined
  }
}

async function finishScan(state: ScanTaskState) {
  if (state.status === 'completed') {
    const parts = [`发现 ${state.added + state.updated + state.unchanged} 本`]
    if (state.added) parts.push(`新增 ${state.added}`)
    if (state.updated) parts.push(`更新 ${state.updated}`)
    if (state.removed) parts.push(`下架 ${state.removed}`)
    if (state.skipped) parts.push(`跳过 ${state.skipped}`)
    ElMessage.success(`扫描完成：${parts.join('，')}`)
    if (state.truncated) ElMessage.warning('文件数达到单次扫描上限，其余文件未处理')
  } else if (state.status === 'cancelled') {
    ElMessage.info('扫描已停止，本次进度未保存')
  } else if (state.status === 'failed') {
    ElMessage.error(state.error || '扫描失败')
  }
  await Promise.all([loadBooks(), loadLibrary()])
}

async function pollScan() {
  try {
    const wasRunning = isScanning.value
    const state = await getLibraryScan()
    scanState.value = state
    if (state.status === 'running') return
    stopScanPolling()
    if (wasRunning) await finishScan(state)
  } catch (err) {
    stopScanPolling()
    ElMessage.error((err as Error).message)
  }
}

function startScanPolling() {
  stopScanPolling()
  scanTimer = setInterval(() => void pollScan(), 1500)
}

async function runScan(path?: string) {
  try {
    const state = await startLibraryScan(path)
    scanState.value = state
    if (state.status === 'running') startScanPolling()
  } catch (err) {
    ElMessage.error((err as Error).message)
  }
}

async function stopScan() {
  try {
    scanState.value = await cancelLibraryScan()
  } catch (err) {
    ElMessage.error((err as Error).message)
  }
}

async function syncScanState() {
  try {
    const state = await getLibraryScan()
    scanState.value = state
    if (state.status === 'running') startScanPolling()
  } catch {
    // The dialog still works without live progress.
  }
}

async function addSource() {
  if (!newSource.value.trim()) {
    ElMessage.warning('请输入目录路径')
    return
  }
  addingSource.value = true
  try {
    await addLibrarySource(newSource.value.trim())
    ElMessage.success('目录已添加，开始扫描…')
    newSource.value = ''
    await runScan()
  } catch (err) {
    ElMessage.error((err as Error).message)
  } finally {
    addingSource.value = false
  }
}

async function removeSource(source: LibrarySource) {
  try {
    await ElMessageBox.confirm(
      `从书库移除该目录？目录内的书会从书架消失（不会删除源文件）。\n${source.path}`,
      '移除目录',
      { confirmButtonText: '移除', cancelButtonText: '取消', type: 'warning' }
    )
  } catch {
    return
  }
  try {
    const result = await removeLibrarySource(source.path)
    library.value = result.info
    await loadBooks()
    ElMessage.success(`已移除目录${result.removed ? `及 ${result.removed} 本书` : ''}`)
  } catch (err) {
    ElMessage.error((err as Error).message)
  }
}

const allRestoreSelected = computed(
  () =>
    filteredExcludedBooks.value.length > 0 &&
    filteredExcludedBooks.value.every((book) => restoreSelected.value.includes(book.path))
)

async function openRestoreDialog() {
  restoreDialog.value = true
  restoreSelected.value = []
  restoreKeyword.value = ''
  restorePage.value = 1
  excludedLoading.value = true
  try {
    excludedBooks.value = await listExcludedBooks()
  } catch (err) {
    ElMessage.error((err as Error).message)
  } finally {
    excludedLoading.value = false
  }
}

function toggleAllRestore() {
  const paths = filteredExcludedBooks.value.map((book) => book.path)
  if (allRestoreSelected.value) {
    const drop = new Set(paths)
    restoreSelected.value = restoreSelected.value.filter((path) => !drop.has(path))
  } else {
    restoreSelected.value = [...new Set([...restoreSelected.value, ...paths])]
  }
}

function invertRestore() {
  const selected = new Set(restoreSelected.value)
  const inverted = filteredExcludedBooks.value
    .filter((book) => !selected.has(book.path))
    .map((book) => book.path)
  const visible = new Set(filteredExcludedBooks.value.map((book) => book.path))
  restoreSelected.value = [...restoreSelected.value.filter((path) => !visible.has(path)), ...inverted]
}

async function restorePaths(paths: string[]) {
  if (!paths.length) return
  restoring.value = true
  try {
    const { restored } = await restoreExcludedBooks(paths)
    restoreDialog.value = false
    ElMessage.success(`已恢复 ${restored} 本，正在重新扫描…`)
    await runScan()
    await loadLibrary()
  } catch (err) {
    ElMessage.error((err as Error).message)
  } finally {
    restoring.value = false
  }
}

async function submitRestore() {
  await restorePaths([...restoreSelected.value])
}

async function restoreAll() {
  const total = excludedBooks.value.length
  if (!total) return
  try {
    await ElMessageBox.confirm(`确定恢复全部 ${total} 本已移除书籍？`, '一键恢复', {
      confirmButtonText: '恢复全部',
      cancelButtonText: '取消',
      type: 'warning',
    })
  } catch {
    return
  }
  await restorePaths(excludedBooks.value.map((book) => book.path))
}

function handleCommand(command: string, book: BookSummary) {
  if (command === 'open') openBook(book)
  else if (command === 'remove') removeBook(book)
}

async function removeBook(book: BookSummary) {
  const tip =
    book.source === 'scan'
      ? `将《${book.title}》从书架移除？源文件不会被删除，重新扫描也不会再出现（可在书库对话框恢复）。`
      : `删除《${book.title}》及其生成的音频？`
  try {
    await ElMessageBox.confirm(tip, book.source === 'scan' ? '移出书架' : '删除确认', {
      confirmButtonText: book.source === 'scan' ? '移除' : '删除',
      cancelButtonText: '取消',
      type: 'warning',
    })
  } catch {
    return
  }
  try {
    await deleteBook(book.id)
    await Promise.all([loadBooks(), loadLibrary()])
    ElMessage.success('已移除')
  } catch (err) {
    ElMessage.error((err as Error).message)
  }
}

async function clearAllBooks() {
  const total = totalAll.value
  if (!total) return
  try {
    await ElMessageBox.confirm(
      `将清空书架上的全部 ${total} 本书。\n扫描书：源 txt 保留，之后重新扫描不会再出现，可在书库对话框恢复；\n导入书：删除存储副本；所有书籍的生成任务与音频也会一并清除。`,
      '清空书架',
      { confirmButtonText: '清空', cancelButtonText: '取消', type: 'warning' }
    )
  } catch {
    return
  }
  clearing.value = true
  try {
    const { removed } = await clearBooks()
    pageEntries.value = []
    totalBooks.value = 0
    scopeBooks.value = 0
    totalAll.value = 0
    shelfKey.value = ''
    folderPath.value = []
    keyword.value = ''
    currentPage.value = 1
    await Promise.all([loadBooks(), loadLibrary()])
    ElMessage.success(`已清空书架（${removed} 本）`)
  } catch (err) {
    ElMessage.error((err as Error).message)
  } finally {
    clearing.value = false
  }
}

function decodeStrict(buffer: ArrayBuffer, encoding: string): string | null {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(buffer)
  } catch {
    return null
  }
}

const FREQUENT_HANZI = new Set(
  '的一是在不了有和人这中大为上个国我以要他时来用们生到作地于出就分对成会可主发年动同工也能下过子说产种面而方后多定行学法所民得经十三之进着等部度家电力里如水化高自二理起小物现实加量都两体制机当使点从业本去把性好应开它合还因由其些然前外天政四日那社义事平形相全表间样与关各重新线内数正心反你明看原又么利比或但质气第向道命此变条只没结解问意建月公无系军很情者最立代想已通并提直题党程展五果料象员革位入常文总次品式活设及管特件长求老头基资边流路级少图山统接知较将组见计别她手角期根论运农指几九区强放决西被干做必战先回则任取据处理世车价济报步海言论真给级数与门即保治北造百规热领七海口东导器压志金增争阶油思术极交受联什认六共权收证改清己美再采转更单风切打白教速花带安场身例务具万每目至达走积示议声斗完类八离华名确才科张信马节话米整空元况今集温传土许群广石记需段研界拉林律叫且究观越织装影算低持音众书布复容儿须际商非验连断深难近矿千周委素技备半办青省列习响约支般史感劳便团往酸历市克何除消构府称太准精值号率族维划选标写存候毛亲快效斯院查江型眼王按格养易置派层片始却专状育厂京识适属圆包火住调满县局照参红细引听该铁价严龙飞'
)

function textScore(text: string): number {
  const sample = text.slice(0, 50000)
  if (!sample) return 0
  let score = 0
  for (const char of sample) {
    const code = char.codePointAt(0) as number
    if (code === 0x0a || code === 0x0d || code === 0x09) score += 0.1
    else if (code === 0xfffd || code < 0x20) score -= 5
    else if (code >= 0x20 && code <= 0x7e) score += 1
    else if (
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef) ||
      (code >= 0x2010 && code <= 0x206f)
    ) {
      score += 1
    } else if (FREQUENT_HANZI.has(char)) score += 2
    else if (code >= 0x4e00 && code <= 0x9fff) score += 0.2
    else score -= 1
  }
  return score / sample.length
}

async function readTextFile(file: File): Promise<string> {
  const buffer = await file.arrayBuffer()
  const bytes = new Uint8Array(buffer)
  const head = (values: number[]) => values.every((value, index) => bytes[index] === value)
  if (head([0xef, 0xbb, 0xbf])) return new TextDecoder('utf-8').decode(new Uint8Array(buffer, 3))
  if (head([0xff, 0xfe])) return new TextDecoder('utf-16le').decode(new Uint8Array(buffer, 2))
  if (head([0xfe, 0xff])) return new TextDecoder('utf-16be').decode(new Uint8Array(buffer, 2))
  const utf8 = decodeStrict(buffer, 'utf-8')
  if (utf8 !== null) return utf8

  // No BOM and not UTF-8: score the likely encodings and keep the most readable text,
  // so GB18030 files with stray bytes and BOM-less UTF-16 both import correctly.
  const candidates: string[] = []
  for (const encoding of ['gb18030', 'utf-16le', 'utf-16be', 'utf-8'] as const) {
    if ((encoding === 'utf-16le' || encoding === 'utf-16be') && bytes.length % 2 !== 0) continue
    candidates.push(new TextDecoder(encoding).decode(buffer))
  }
  let best = candidates[0]
  let bestScore = textScore(best)
  for (const candidate of candidates.slice(1)) {
    const score = textScore(candidate)
    if (score > bestScore) {
      best = candidate
      bestScore = score
    }
  }
  return best
}

function afterImport(book: { id: string; title: string; chapterCount: number; imported?: number }) {
  const count = book.imported ?? 1
  ElMessage.success(
    count > 1 ? `已导入 ${count} 本，进入《${book.title}》` : `已导入：${book.title}（${book.chapterCount} 章）`
  )
  router.push(`/novel/${book.id}`)
}

async function importBook(title: string, text: string) {
  afterImport(await createBook(title, text))
}

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

async function handleFile(uploadFile: UploadFile) {
  const raw = uploadFile.raw
  if (!raw) return
  try {
    if (/\.(epub|pdf|mobi|docx|doc|chm|zip|rar)$/i.test(raw.name)) {
      afterImport(await createBookFromFile(raw.name, toBase64(await raw.arrayBuffer())))
    } else {
      const text = await readTextFile(raw)
      await importBook(raw.name.replace(/\.txt$/i, ''), text)
    }
  } catch (err) {
    ElMessage.error((err as Error).message)
  } finally {
    uploadRef.value?.clearFiles()
  }
}

function openPaste() {
  pasteTitle.value = ''
  pasteText.value = ''
  pasteDialog.value = true
}

async function submitPaste() {
  if (!pasteText.value.trim()) {
    ElMessage.warning('请粘贴正文内容')
    return
  }
  pasteLoading.value = true
  try {
    await importBook(pasteTitle.value.trim(), pasteText.value)
    pasteDialog.value = false
  } catch (err) {
    ElMessage.error((err as Error).message)
  } finally {
    pasteLoading.value = false
  }
}

onMounted(() => {
  void loadBooks()
  void syncScanState()
})

onBeforeUnmount(() => {
  stopScanPolling()
  clearTimeout(loadTimer)
})
</script>

<style scoped lang="less">
.novel-page {
  max-width: var(--ev-page-max);
  margin: 0 auto;
  padding: 28px 0 56px;
}
.page-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  margin-bottom: 18px;
  h1 {
    margin: 0 0 6px;
    font-size: 26px;
    color: var(--ev-text);
  }
  p {
    margin: 0;
    color: var(--ev-text-muted, #6b7280);
    font-size: 14px;
  }
}
.head-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 18px;
}
.search {
  max-width: 260px;
}
.sort-select {
  width: 116px;
}
.hint {
  font-size: 12px;
  color: var(--ev-text-muted, #6b7280);
}
.spacer {
  flex: 1;
}
.view-toggle {
  :deep(.el-radio-button__inner) {
    display: flex;
    align-items: center;
    padding: 6px 10px;
  }
}
.crumbs {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  margin: -4px 0 16px;
  font-size: 13px;
}
.crumb {
  color: var(--ev-text-muted, #6b7280);
  cursor: pointer;
  &:hover {
    color: var(--ev-accent, #409eff);
  }
  &.current {
    color: var(--ev-text);
    cursor: default;
    font-weight: 600;
  }
}
.crumb-sep {
  color: var(--ev-text-muted, #c0c4cc);
}
.shelf-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(156px, 1fr));
  gap: 22px 18px;
  min-height: 200px;
}
.pager {
  display: flex;
  justify-content: center;
  margin-top: 24px;
}
.empty {
  grid-column: 1 / -1;
  padding: 56px 12px;
  text-align: center;
  color: var(--ev-text-muted, #9ca3af);
  font-size: 14px;
  p {
    margin: 0 0 14px;
  }
}
.shelf-list {
  min-height: 200px;
  border: 1px solid var(--ev-border, #e8e8e8);
  border-radius: var(--ev-radius, 10px);
  overflow: hidden;
  background: var(--ev-panel, #fff);
}
.list-head,
.list-row {
  display: grid;
  grid-template-columns: minmax(0, 2.2fr) minmax(0, 1fr) 88px 72px 88px 88px 132px 44px;
  align-items: center;
  gap: 12px;
  padding: 0 14px;
}
.list-head {
  height: 40px;
  font-size: 12px;
  color: var(--ev-muted, #6b6b6b);
  background: #fafafa;
  border-bottom: 1px solid var(--ev-border, #e8e8e8);
  user-select: none;
}
.list-row {
  height: 46px;
  font-size: 13.5px;
  border-bottom: 1px solid var(--ev-border, #e8e8e8);
  cursor: pointer;

  &:last-child {
    border-bottom: none;
  }
  &:hover {
    background: rgba(64, 159, 255, 0.06);
  }
  .col-name {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .row-icon {
    flex: none;
    color: #e6a23c;
  }
  .row-icon.book {
    color: var(--ev-text-muted, #9ca3af);
  }
  .row-icon.shelf {
    color: #4a6fd4;
  }
  .row-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .muted {
    color: var(--ev-text-muted, #c0c4cc);
  }
  .book-format {
    margin-left: 0;
  }
  .col-author {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--ev-text-2, #3a3a3a);
  }
  .col-time {
    color: var(--ev-muted, #6b6b6b);
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
  }
  .row-menu {
    padding: 2px 6px;
  }
}
.list-row.folder-row {
  .row-title {
    font-weight: 500;
  }
  &.archive-row .row-icon {
    color: #4a6fd4;
  }
}
.row-tag {
  flex: none;
  transform: scale(0.9);
}
.book-card {
  cursor: pointer;
  transition: transform 0.18s ease;
  &:hover {
    transform: translateY(-4px);
    .book-name {
      color: var(--ev-accent, #409eff);
    }
  }
}
.cover-wrap {
  position: relative;
}
.folder-face {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  aspect-ratio: 3 / 4;
  border-radius: 8px;
  color: #fff;
  background: linear-gradient(150deg, hsl(38 76% 60%) 0%, hsl(26 70% 46%) 100%);
  box-shadow: inset -10px 0 18px -12px rgba(0, 0, 0, 0.35), 0 6px 14px -8px rgba(0, 0, 0, 0.35);
  transition: filter 0.18s ease;
}
.folder-card:hover .folder-face {
  filter: brightness(1.04);
}
.archive-card .folder-face {
  background: linear-gradient(150deg, hsl(210 62% 56%) 0%, hsl(228 58% 40%) 100%);
}
.shelf-card .folder-face {
  background: linear-gradient(150deg, hsl(196 58% 50%) 0%, hsl(224 52% 38%) 100%);
}
.shelf-scan-btn {
  position: absolute;
  top: 8px;
  right: 8px;
  color: #fff;
  background: rgba(0, 0, 0, 0.22);
  backdrop-filter: blur(2px);
  &:hover,
  &:focus {
    color: #fff;
    background: rgba(0, 0, 0, 0.4);
  }
  &.is-disabled {
    color: rgba(255, 255, 255, 0.6);
    background: rgba(0, 0, 0, 0.14);
  }
}
.row-scan {
  display: flex;
  justify-content: flex-end;
}
.archive-tag {
  position: absolute;
  right: 8px;
  bottom: 8px;
  padding: 1px 6px;
  border-radius: 4px;
  background: rgba(0, 0, 0, 0.3);
  color: #fff;
  font-size: 11px;
  letter-spacing: 0.4px;
  backdrop-filter: blur(2px);
}
.source-tag {
  position: absolute;
  left: 8px;
  bottom: 8px;
  padding: 1px 6px;
  border-radius: 4px;
  background: rgba(0, 0, 0, 0.35);
  color: #fff;
  font-size: 11px;
  backdrop-filter: blur(2px);
}
.book-menu {
  position: absolute;
  top: 4px;
  right: 4px;
}
.menu-btn {
  color: #fff;
  background: rgba(0, 0, 0, 0.25);
  min-width: 24px;
  padding: 0 6px;
  &:hover {
    background: rgba(0, 0, 0, 0.45);
    color: #fff;
  }
}
.book-info {
  padding: 8px 2px 0;
}
.book-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--ev-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: color 0.18s;
}
.book-sub {
  margin-top: 2px;
  font-size: 12px;
  color: var(--ev-text-muted, #6b7280);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.book-meta {
  margin-top: 2px;
  font-size: 12px;
  color: var(--ev-text-muted, #9ca3af);
}
.book-meta.shelf-path {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.book-format {
  display: inline-block;
  margin-left: 6px;
  padding: 0 5px;
  border: 1px solid var(--ev-border, #d1d5db);
  border-radius: 4px;
  font-size: 11px;
  line-height: 16px;
  color: var(--ev-text-muted, #6b7280);
  vertical-align: 1px;
}
.library-dir {
  margin: 12px 0;
  font-size: 13px;
  color: var(--ev-text-muted, #6b7280);
  code {
    padding: 2px 6px;
    border-radius: 4px;
    background: rgba(0, 0, 0, 0.05);
    font-size: 12px;
    word-break: break-all;
  }
}
.scan-banner {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 14px;
  padding: 8px 12px;
  border: 1px solid rgba(64, 158, 255, 0.35);
  border-radius: 8px;
  background: rgba(64, 158, 255, 0.08);
  font-size: 13px;
}
.scan-banner-main {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex: 1;
}
.scan-banner-text {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.scan-banner-bar {
  flex: 1;
  min-width: 120px;
}
.scan-banner-count {
  color: var(--ev-text-muted, #6b7280);
  white-space: nowrap;
}
.scan-progress {
  margin: 12px 0;
  padding: 10px 12px;
  border: 1px solid rgba(64, 158, 255, 0.3);
  border-radius: 8px;
  background: rgba(64, 158, 255, 0.06);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.scan-progress-head {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  font-size: 13px;
}
.scan-current {
  font-size: 12px;
  color: var(--ev-text-muted, #6b7280);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.scan-counts {
  font-size: 12px;
  color: var(--ev-text-muted, #6b7280);
}
.scan-skipped {
  margin: 4px 0 12px;
  border-top: none;
  border-bottom: none;
  :deep(.el-collapse-item__header) {
    font-size: 13px;
    color: var(--ev-text-muted, #6b7280);
  }
  :deep(.el-collapse-item__content) {
    padding-bottom: 4px;
  }
}
.skipped-item {
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding: 4px 0;
  font-size: 12px;
  line-height: 1.5;
  border-top: 1px dashed rgba(0, 0, 0, 0.05);
}
.skipped-path {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ev-text, #303133);
}
.skipped-reason {
  flex: none;
  max-width: 45%;
  color: #d97706;
}
.source-list {
  max-height: 220px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 12px;
}
.source-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid rgba(0, 0, 0, 0.06);
  border-radius: 8px;
}
.source-main {
  min-width: 0;
}
.source-path {
  font-size: 13px;
  word-break: break-all;
}
.source-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
  font-size: 12px;
  color: var(--ev-text-muted, #6b7280);
}
.source-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: none;
}
.source-add {
  display: flex;
  gap: 8px;
}
.scan-foot {
  display: flex;
  align-items: center;
  width: 100%;
}
.restore-tip {
  margin: 0 0 12px;
  font-size: 13px;
  color: var(--ev-text-muted, #6b7280);
}
.restore-search {
  margin-bottom: 10px;
}
.restore-pager {
  margin-top: 10px;
  display: flex;
  justify-content: center;
}
.restore-list {
  max-height: 360px;
  min-height: 90px;
  overflow-y: auto;
  :deep(.el-checkbox-group) {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
}
.restore-item {
  display: flex;
  align-items: flex-start;
  height: auto;
  margin-right: 0;
  padding: 8px 10px;
  border: 1px solid rgba(0, 0, 0, 0.06);
  border-radius: 8px;
  :deep(.el-checkbox__input) {
    margin-top: 2px;
  }
  :deep(.el-checkbox__label) {
    min-width: 0;
  }
}
.restore-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.restore-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--ev-text);
}
.restore-sub {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--ev-text-muted, #6b7280);
}
.restore-path {
  font-size: 11px;
  color: var(--ev-text-muted, #9ca3af);
  word-break: break-all;
}
.restore-empty {
  padding: 30px 0;
  text-align: center;
  font-size: 13px;
  color: var(--ev-text-muted, #9ca3af);
}
.restore-count {
  font-size: 12px;
  color: var(--ev-text-muted, #6b7280);
}
@media (max-width: 900px) {
  .list-head,
  .list-row {
    grid-template-columns: minmax(0, 2fr) 76px 84px 110px 40px;
  }
  .list-head span:nth-child(2),
  .list-head span:nth-child(5),
  .list-head span:nth-child(6),
  .list-row > span:nth-child(2),
  .list-row > span:nth-child(5),
  .list-row > span:nth-child(6) {
    display: none;
  }
}
@media (max-width: 620px) {
  .list-head,
  .list-row {
    grid-template-columns: minmax(0, 1fr) 76px 40px;
    padding: 0 10px;
    gap: 8px;
  }
  .list-head span:nth-child(3),
  .list-head span:nth-child(7),
  .list-row > span:nth-child(3),
  .list-row > span:nth-child(7) {
    display: none;
  }
}
@media (max-width: 768px) {
  .novel-page {
    padding-top: 16px;
  }
  .shelf-grid {
    grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
    gap: 16px 12px;
  }
  .search {
    max-width: none;
    flex: 1;
  }
  .source-add {
    flex-direction: column;
  }
}
</style>
